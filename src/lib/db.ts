import Dexie, { type Table, type EntityTable } from 'dexie';
import {
  DEFAULT_SETTINGS,
  type AppSetting,
  type BackupExportEnvelope,
  type Conversation,
  type ConversationBundle,
  type ConversationListItemUpdate,
  type ExtensionSettings,
  type MessageNode,
  type ParsedConversationPayload,
  type StreamTurnPayload,
} from './types';
import { countDisplayableMessages, isDisplayableMessage } from './tree';

export class ChatBackupDB extends Dexie {
  conversations!: EntityTable<Conversation, 'id'>;
  nodes!: Table<MessageNode, [string, string]>;
  settings!: EntityTable<AppSetting, 'key'>;

  constructor(name = 'ChatGPTLocalBackup') {
    super(name);

    this.version(1).stores({
      // Primary key: ChatGPT conversation UUID
      conversations: 'id, updatedAt, createdAt, isArchived, *tags',

      // Primary key: unique message node_id
      // Compound index [conversationId+createdAt] for fast timeline loading
      messages: 'id, conversationId, parentId, [conversationId+createdAt], role',

      // Key-value local settings store
      settings: 'key',
    });

    // IndexedDB requires a new store to change the primary key. Copy in
    // bounded batches before dropping the original store in the same upgrade.
    this.version(2).stores({
      nodes: '[conversationId+id], conversationId, [conversationId+createdAt]',
    }).upgrade(async (tx) => {
      const legacy = tx.table<MessageNode, string>('messages');
      const counts = new Map<string, number>();
      let batch = await legacy.orderBy('id').limit(500).toArray();
      while (batch.length) {
        await tx.table('nodes').bulkAdd(batch);
        for (const node of batch) {
          if (isDisplayableMessage(node)) {
            counts.set(node.conversationId, (counts.get(node.conversationId) ?? 0) + 1);
          }
        }
        batch = await legacy.where('id').above(batch[batch.length - 1].id).limit(500).toArray();
      }
      await tx.table<Conversation>('conversations').toCollection().modify((conv) => {
        conv.messageCount = counts.get(conv.id) ?? 0;
      });
    });
    this.version(3).stores({ messages: null });
  }
}

export const db = new ChatBackupDB();

async function mergeSnapshotMessages(
  payload: ParsedConversationPayload,
  database: ChatBackupDB,
  preferExisting = false
) {
  const existingMsgs = await database.nodes
    .where('conversationId')
    .equals(payload.conversation.id)
    .toArray();
  const existingMsgMap = new Map(existingMsgs.map((m) => [m.id, m]));

  const mergedMessages: MessageNode[] = payload.messages.map((incoming) => {
    if (incoming.conversationId !== payload.conversation.id) {
      throw new Error('Message belongs to another conversation.');
    }
    const prev = existingMsgMap.get(incoming.id);
    if (!prev) return incoming;
    const [older, newer] = preferExisting ? [incoming, prev] : [prev, incoming];
    const childrenSet = new Set([...prev.childrenIds, ...incoming.childrenIds]);
    return {
      ...older,
      ...newer,
      content: newer.content || older.content,
      childrenIds: Array.from(childrenSet),
      metadata: {
        ...older.metadata,
        ...newer.metadata,
      },
    };
  });

  if (mergedMessages.length > 0) {
    await database.nodes.bulkPut(mergedMessages);
  }

  for (const node of mergedMessages) existingMsgMap.set(node.id, node);
  return countDisplayableMessages([...existingMsgMap.values()]);
}

/**
 * Upserts a full conversation snapshot (e.g. from GET /backend-api/conversation/:id).
 * Preserves existing user tags and merges childrenIds so previously captured branches aren't lost.
 */
export async function upsertFullConversation(
  payload: ParsedConversationPayload,
  database: ChatBackupDB = db
): Promise<Conversation> {
  const now = Date.now();

  return database.transaction('rw', database.conversations, database.nodes, database.settings, async () => {
    const existingConv = await database.conversations.get(payload.conversation.id);
    const messageCount = await mergeSnapshotMessages(payload, database);

    const conversation: Conversation = {
      id: payload.conversation.id,
      title: payload.conversation.title || existingConv?.title || 'Untitled Chat',
      createdAt: payload.conversation.createdAt || existingConv?.createdAt || now,
      updatedAt: Math.max(payload.conversation.updatedAt || 0, existingConv?.updatedAt || 0) || now,
      lastSyncedAt: now,
      currentNodeId: payload.conversation.currentNodeId || existingConv?.currentNodeId || '',
      modelSlug: payload.conversation.modelSlug ?? existingConv?.modelSlug,
      isArchived: payload.conversation.isArchived ?? existingConv?.isArchived ?? false,
      tags: existingConv?.tags ?? payload.conversation.tags ?? [],
      messageCount,
    };

    await database.conversations.put(conversation);
    await database.settings.put({ key: 'lastSyncAt', value: now });

    return conversation;
  });
}

/**
 * Upserts an incremental turn captured from a live SSE stream.
 * Maintains parent <-> child links accurately so branching works seamlessly.
 */
export async function upsertStreamTurn(
  turn: StreamTurnPayload,
  database: ChatBackupDB = db
): Promise<Conversation> {
  const now = Date.now();

  return database.transaction('rw', database.conversations, database.nodes, database.settings, async () => {
    const existingConv = await database.conversations.get(turn.conversationId);
    if (turn.userMessage && turn.userMessage.id === turn.assistantMessage?.id) {
      throw new Error('Duplicate message ID in stream turn.');
    }
    const toWrite: MessageNode[] = [];
    let messageCount = existingConv?.messageCount ?? 0;

    const mergeNode = async (incoming: MessageNode) => {
      if (incoming.conversationId !== turn.conversationId) {
        throw new Error('Message belongs to another conversation.');
      }
      const prev = await database.nodes.get([turn.conversationId, incoming.id]);
      const childrenIds = Array.from(
        new Set([...(prev?.childrenIds ?? []), ...incoming.childrenIds])
      );
      const merged: MessageNode = {
        ...prev,
        ...incoming,
        content: incoming.content || prev?.content || '',
        childrenIds,
        metadata: {
          ...prev?.metadata,
          ...incoming.metadata,
        },
      };
      if (prev && isDisplayableMessage(prev)) messageCount--;
      if (isDisplayableMessage(merged)) messageCount++;
      messageCount = Math.max(0, messageCount);
      toWrite.push(merged);

      // Ensure parent's childrenIds includes this node
      if (merged.parentId) {
        const parentInBatch = toWrite.find((n) => n.id === merged.parentId);
        if (parentInBatch) {
          if (!parentInBatch.childrenIds.includes(merged.id)) {
            parentInBatch.childrenIds.push(merged.id);
          }
        } else {
          const parentInDb = await database.nodes.get([turn.conversationId, merged.parentId]);
          if (parentInDb && !parentInDb.childrenIds.includes(merged.id)) {
            toWrite.push({
              ...parentInDb,
              childrenIds: [...parentInDb.childrenIds, merged.id],
            });
          }
        }
      }
    };

    if (turn.userMessage) {
      await mergeNode(turn.userMessage);
    }
    if (turn.assistantMessage) {
      await mergeNode(turn.assistantMessage);
    }

    if (toWrite.length > 0) {
      await database.nodes.bulkPut(toWrite);
    }

    const fallbackTitle =
      turn.title ||
      existingConv?.title ||
      turn.userMessage?.content.trim().slice(0, 72) ||
      'Untitled Chat';

    const conversation: Conversation = {
      id: turn.conversationId,
      title: fallbackTitle,
      createdAt: existingConv?.createdAt ?? turn.userMessage?.createdAt ?? now,
      updatedAt: Math.max(turn.updatedAt || now, existingConv?.updatedAt ?? 0),
      lastSyncedAt: now,
      currentNodeId:
        turn.currentNodeId ||
        turn.assistantMessage?.id ||
        turn.userMessage?.id ||
        existingConv?.currentNodeId ||
        '',
      modelSlug:
        turn.modelSlug ||
        turn.assistantMessage?.metadata?.modelSlug ||
        existingConv?.modelSlug,
      isArchived: existingConv?.isArchived ?? false,
      tags: existingConv?.tags ?? [],
      messageCount,
    };

    await database.conversations.put(conversation);
    await database.settings.put({ key: 'lastSyncAt', value: now });

    return conversation;
  });
}

/**
 * Updates metadata (title, archive status, updatedAt) for already-captured conversations
 * when observed in sidebar list or PATCH responses.
 */
export async function updateExistingConversationsMetadata(
  updates: ConversationListItemUpdate[],
  database: ChatBackupDB = db
): Promise<number> {
  if (updates.length === 0) return 0;

  let updatedCount = 0;
  await database.transaction('rw', database.conversations, async () => {
    for (const item of updates) {
      const existing = await database.conversations.get(item.id);
      if (!existing) continue;

      const next: Conversation = {
        ...existing,
        title: item.title !== undefined && item.title.trim() ? item.title : existing.title,
        isArchived: item.isArchived !== undefined ? item.isArchived : existing.isArchived,
        updatedAt: item.updatedAt ? Math.max(item.updatedAt, existing.updatedAt) : existing.updatedAt,
      };
      await database.conversations.put(next);
      updatedCount++;
    }
  });
  return updatedCount;
}

export async function getConversationBundle(
  conversationId: string,
  database: ChatBackupDB = db
): Promise<ConversationBundle | null> {
  const conversation = await database.conversations.get(conversationId);
  if (!conversation) return null;

  const messages = await database.nodes
    .where('[conversationId+createdAt]')
    .between([conversationId, Dexie.minKey], [conversationId, Dexie.maxKey])
    .toArray();

  return { conversation, messages };
}

export async function getAllConversationBundles(
  database: ChatBackupDB = db
): Promise<ConversationBundle[]> {
  const conversations = await database.conversations.orderBy('updatedAt').reverse().toArray();
  const allMessages = await database.nodes.toArray();

  const grouped = new Map<string, MessageNode[]>();
  for (const msg of allMessages) {
    const arr = grouped.get(msg.conversationId);
    if (arr) arr.push(msg);
    else grouped.set(msg.conversationId, [msg]);
  }

  return conversations.map((conversation) => ({
    conversation,
    messages: (grouped.get(conversation.id) ?? []).sort((a, b) => a.createdAt - b.createdAt),
  }));
}

export async function deleteConversation(
  conversationId: string,
  database: ChatBackupDB = db
): Promise<void> {
  await database.transaction('rw', database.conversations, database.nodes, async () => {
    await database.nodes.where('conversationId').equals(conversationId).delete();
    await database.conversations.delete(conversationId);
  });
}

export async function updateConversationTags(
  conversationId: string,
  tags: string[],
  database: ChatBackupDB = db
): Promise<void> {
  const cleaned = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
  await database.conversations.update(conversationId, { tags: cleaned });
}

export async function toggleConversationArchive(
  conversationId: string,
  database: ChatBackupDB = db
): Promise<boolean> {
  const existing = await database.conversations.get(conversationId);
  if (!existing) return false;
  const nextState = !existing.isArchived;
  await database.conversations.update(conversationId, { isArchived: nextState });
  return nextState;
}

export async function getExtensionSettings(
  database: ChatBackupDB = db
): Promise<ExtensionSettings> {
  const rows = await database.settings.toArray();
  const map = new Map(rows.map((r) => [r.key, r.value]));

  return {
    locale: (map.get('locale') as ExtensionSettings['locale']) ?? DEFAULT_SETTINGS.locale,
    theme: (map.get('theme') as ExtensionSettings['theme']) ?? DEFAULT_SETTINGS.theme,
    autoBackupSchedule:
      (map.get('autoBackupSchedule') as ExtensionSettings['autoBackupSchedule']) ??
      DEFAULT_SETTINGS.autoBackupSchedule,
    lastExportAt: (map.get('lastExportAt') as number | null) ?? DEFAULT_SETTINGS.lastExportAt,
    lastSyncAt: (map.get('lastSyncAt') as number | null) ?? DEFAULT_SETTINGS.lastSyncAt,
    captureEnabled:
      (map.get('captureEnabled') as boolean | undefined) ?? DEFAULT_SETTINGS.captureEnabled,
  };
}

export async function setExtensionSetting<K extends keyof ExtensionSettings>(
  key: K,
  value: ExtensionSettings[K],
  database: ChatBackupDB = db
): Promise<void> {
  await database.settings.put({ key, value });
}

export async function getDatabaseStats(database: ChatBackupDB = db): Promise<{
  conversationCount: number;
  messageCount: number;
  lastSyncAt: number | null;
  lastExportAt: number | null;
}> {
  const [conversationCount, messageCount, settings] = await Promise.all([
    database.conversations.count(),
    database.nodes.count(),
    getExtensionSettings(database),
  ]);

  return {
    conversationCount,
    messageCount,
    lastSyncAt: settings.lastSyncAt,
    lastExportAt: settings.lastExportAt,
  };
}

export async function importBackupEnvelope(
  envelope: BackupExportEnvelope,
  database: ChatBackupDB = db
): Promise<{ importedConversations: number; importedMessages: number }> {
  let importedConversations = 0;
  let importedMessages = 0;

  await database.transaction('rw', database.conversations, database.nodes, async () => {
    for (const bundle of envelope.conversations) {
      if (!bundle?.conversation?.id || !Array.isArray(bundle.messages)) continue;
      const existing = await database.conversations.get(bundle.conversation.id);
      const incoming = bundle.conversation;
      const preferExisting = !!existing && existing.updatedAt > incoming.updatedAt;
      const messageCount = await mergeSnapshotMessages(bundle, database, preferExisting);
      const latest = preferExisting ? existing : incoming;
      await database.conversations.put({
        ...latest,
        tags: [...new Set([...(existing?.tags ?? []), ...(incoming.tags ?? [])])],
        messageCount,
      });
      importedConversations++;
      importedMessages += bundle.messages.length;
    }
  });

  return { importedConversations, importedMessages };
}

export async function clearAllBackups(database: ChatBackupDB = db): Promise<void> {
  await database.transaction('rw', database.conversations, database.nodes, async () => {
    await database.nodes.clear();
    await database.conversations.clear();
  });
}
