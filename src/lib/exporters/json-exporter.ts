import type {
  BackupExportEnvelope,
  ConversationBundle,
} from '../types';
import { parseFullConversationResponse } from '../parser/chatgpt-parser';

/**
 * Serializes one or more conversations (including full branching message trees)
 * into a lossless ChatVault JSON backup envelope.
 */
export function exportBundlesToJson(bundles: ConversationBundle[]): string {
  const envelope: BackupExportEnvelope = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    generator: 'ChatVault Local ChatGPT Backup v1.0',
    conversationCount: bundles.length,
    conversations: bundles,
  };
  return JSON.stringify(envelope, null, 2);
}

/**
 * Parses an imported JSON string into a normalized `BackupExportEnvelope`.
 * Supports:
 * 1. ChatVault's own `BackupExportEnvelope` (schemaVersion: 1)
 * 2. Official OpenAI ChatGPT `conversations.json` export (array of raw conversation objects)
 * 3. Single conversation bundle `{ conversation, messages }`
 */
export function parseImportedBackupJson(rawText: string): BackupExportEnvelope {
  const parsed: unknown = JSON.parse(rawText);

  // Format 1: ChatVault BackupExportEnvelope
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as BackupExportEnvelope).conversations)
  ) {
    const env = parsed as BackupExportEnvelope;
    const valid = env.conversations.filter(
      (b) => b?.conversation?.id && Array.isArray(b.messages)
    );
    return {
      schemaVersion: 1,
      exportedAt: env.exportedAt ?? new Date().toISOString(),
      generator: env.generator ?? 'ChatVault Import',
      conversationCount: valid.length,
      conversations: valid,
    };
  }

  // Format 2: Single ConversationBundle
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed as ConversationBundle).conversation?.id &&
    Array.isArray((parsed as ConversationBundle).messages)
  ) {
    const bundle = parsed as ConversationBundle;
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      generator: 'ChatVault Single Import',
      conversationCount: 1,
      conversations: [bundle],
    };
  }

  // Format 3: Official OpenAI `conversations.json` (array of raw ChatGPT conversation dicts)
  if (Array.isArray(parsed)) {
    const now = Date.now();
    const bundles: ConversationBundle[] = [];
    for (const rawItem of parsed) {
      const id =
        typeof (rawItem as Record<string, unknown>)?.conversation_id === 'string'
          ? String((rawItem as Record<string, unknown>).conversation_id)
          : typeof (rawItem as Record<string, unknown>)?.id === 'string'
            ? String((rawItem as Record<string, unknown>).id)
            : undefined;
      const converted = parseFullConversationResponse(rawItem, id);
      if (converted) {
        bundles.push({
          conversation: {
            ...converted.conversation,
            tags: [],
            lastSyncedAt: now,
          },
          messages: converted.messages,
        });
      }
    }
    if (bundles.length > 0) {
      return {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        generator: 'OpenAI Export Import',
        conversationCount: bundles.length,
        conversations: bundles,
      };
    }
  }

  throw new Error('Unsupported backup JSON format.');
}
