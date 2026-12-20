import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  ChatBackupDB,
  deleteConversation,
  getConversationBundle,
  updateConversationTags,
  upsertFullConversation,
  upsertStreamTurn,
} from '@/lib/db';

describe('ChatBackupDB (Dexie)', () => {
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
