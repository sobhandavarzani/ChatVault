import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { LocalSearchIndex } from '@/lib/search';
import type { ConversationBundle } from '@/lib/types';
import { exportBundlesToJson, parseImportedBackupJson } from '@/lib/exporters/json-exporter';
import { describe, expect, it, vi } from 'vitest';
import {
  ChatBackupDB,
  deleteConversation,
  getConversationBundle,
  importBackupEnvelope,
  getAllConversationBundles,
  updateConversationTags,
  upsertFullConversation,
  upsertStreamTurn,
} from '@/lib/db';

function sample(id: string): ConversationBundle {
  return {
    conversation: {
      id, title: id, createdAt: 10, updatedAt: 20, lastSyncedAt: 30,
      currentNodeId: 'shared', tags: [], isArchived: false, messageCount: 1,
    },
    messages: [{
      id: 'shared', conversationId: id, parentId: null, childrenIds: [],
      createdAt: 10, role: 'user', content: 'question ' + id, contentType: 'text',
    }],
  };
}

describe('ChatBackupDB (Dexie)', () => {
  it('migrates multiple batches of legacy records and repairs counts', async () => {
    const name = crypto.randomUUID();
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      conversations: 'id, updatedAt, createdAt, isArchived, *tags',
      messages: 'id, conversationId, parentId, [conversationId+createdAt], role',
      settings: 'key',
    });
    const bundle = sample('legacy');
    await legacy.table('conversations').put(bundle.conversation);
    await legacy.table('settings').put({ key: 'locale', value: 'fa' });
    await legacy.table('messages').bulkAdd(Array.from({ length: 501 }, (_, i) => ({
      ...bundle.messages[0], id: String(i), metadata: { isHidden: i === 0 },
    })));
    legacy.close();

    const db = new ChatBackupDB(name);
    const migrated = await getConversationBundle('legacy', db);
    expect(migrated?.conversation.messageCount).toBe(500);
    expect(migrated?.messages).toHaveLength(501);
    expect((await db.settings.get('locale'))?.value).toBe('fa');
    await db.delete();
  });

  it('isolates identical message IDs across chats, search and deletion', async () => {
    const db = new ChatBackupDB(crypto.randomUUID());
    const first = await upsertFullConversation(sample('first'), db);
    expect(first.updatedAt).toBe(20);
    await upsertFullConversation(sample('second'), db);
    const bundles = await getAllConversationBundles(db);
    const index = new LocalSearchIndex();
    index.rebuild(bundles.map(b => b.conversation), bundles.flatMap(b => b.messages));
    const hits = index.search('question');
    expect(hits.size).toBe(2);
    expect(hits.get('first')?.messageId).toBe('shared');
    await deleteConversation('second', db);
    expect((await getConversationBundle('first', db))?.messages).toEqual(sample('first').messages);
    await db.delete();
  });

  it('counts repeated turns and visibility changes without scanning history', async () => {
    const db = new ChatBackupDB(crypto.randomUUID());
    const scan = vi.spyOn(db.nodes, 'where');
    const userMessage = sample('live').messages[0];
    const turn = { conversationId: 'live', userMessage, updatedAt: 20 };
    for (const hidden of [false, false, true, false]) {
      const result = await upsertStreamTurn({
        ...turn, userMessage: { ...userMessage, metadata: { isHidden: hidden } },
      }, db);
      expect(result.messageCount).toBe(hidden ? 0 : 1);
    }
    expect(scan).not.toHaveBeenCalled();
    await db.delete();
  });

  it('merges backup branches and tags and rejects mismatched ownership atomically', async () => {
    const db = new ChatBackupDB(crypto.randomUUID());
    const bundle = sample('local');
    await upsertFullConversation(bundle, db);
    await updateConversationTags('local', ['saved'], db);
    bundle.conversation.updatedAt = 15;
    bundle.messages.push({ ...bundle.messages[0], id: 'other', parentId: 'shared' });
    bundle.messages[0].childrenIds = ['other'];
    bundle.messages[0].content = 'old text';
    bundle.conversation.tags = ['imported'];
    const envelope = parseImportedBackupJson(exportBundlesToJson([bundle]));
    await importBackupEnvelope(envelope, db);
    const restored = await getConversationBundle('local', db);
    expect(restored?.conversation.messageCount).toBe(2);
    expect(restored?.conversation.tags).toEqual(['saved', 'imported']);
    expect(restored?.messages.find(m => m.id === 'shared')).toMatchObject({
      content: 'question local', childrenIds: ['other'],
    });
    const invalid = sample('broken');
    invalid.messages[0].conversationId = 'local';
    envelope.conversations = [sample('rollback'), invalid];
    await expect(importBackupEnvelope(envelope, db)).rejects.toThrow();
    expect(await db.conversations.count()).toBe(1);
    await db.delete();
  });

  it('upserts stream turns without duplicating records and maintains parent-child branch links', async () => {
    const testDb = new ChatBackupDB(`TestDB_${Date.now()}_${Math.random()}`);

    await upsertStreamTurn(
      {
        conversationId: 'c-live',
        title: 'Live Chat',
        modelSlug: 'gpt-4o',
        updatedAt: 2000,
        userMessage: {
          id: 'u1',
          conversationId: 'c-live',
          parentId: null,
          childrenIds: ['a1'],
          role: 'user',
          content: 'Hello',
          contentType: 'text',
          createdAt: 1900,
        },
        assistantMessage: {
          id: 'a1',
          conversationId: 'c-live',
          parentId: 'u1',
          childrenIds: [],
          role: 'assistant',
          content: 'First answer',
          contentType: 'text',
          createdAt: 2000,
        },
      },
      testDb
    );

    // Regenerate a second branch under u1
    await upsertStreamTurn(
      {
        conversationId: 'c-live',
        updatedAt: 3000,
        assistantMessage: {
          id: 'a2',
          conversationId: 'c-live',
          parentId: 'u1',
          childrenIds: [],
          role: 'assistant',
          content: 'Regenerated answer',
          contentType: 'text',
          createdAt: 3000,
        },
      },
      testDb
    );

    await updateConversationTags('c-live', ['important', 'work'], testDb);

    // Full conversation snapshot arrives later — should preserve custom user tags
    await upsertFullConversation(
      {
        conversation: {
          id: 'c-live',
          title: 'Live Chat Renamed',
          createdAt: 1900,
          updatedAt: 3000,
          currentNodeId: 'a2',
          isArchived: false,
          messageCount: 3,
        },
        messages: [],
      },
      testDb
    );

    const bundle = await getConversationBundle('c-live', testDb);
    expect(bundle).not.toBeNull();
    expect(bundle!.conversation.title).toBe('Live Chat Renamed');
    expect(bundle!.conversation.tags).toEqual(['important', 'work']);
    expect(bundle!.messages).toHaveLength(3);

    const u1 = bundle!.messages.find((m) => m.id === 'u1');
    expect(u1?.childrenIds).toEqual(['a1', 'a2']);

    await deleteConversation('c-live', testDb);
    expect(await getConversationBundle('c-live', testDb)).toBeNull();
    await testDb.delete();
  });
});
