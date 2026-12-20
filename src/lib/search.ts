import MiniSearch from 'minisearch';
import type { Conversation, MessageNode } from './types';
import { isDisplayableMessage } from './tree';

export interface SearchDocument {
  id: string;
  conversationId: string;
  title: string;
  content: string;
  role: string;
  tags: string;
}

export interface SearchHit {
  conversationId: string;
  messageId?: string;
  snippet: string;
  score: number;
}

/**
 * Client-side full-text search index over conversation titles, tags, and message content.
 * Supports Unicode (including Persian/Arabic scripts) with prefix and fuzzy matching.
 */
export class LocalSearchIndex {
  private engine: MiniSearch<SearchDocument>;
  private contentById = new Map<string, string>();

  constructor() {
    this.engine = new MiniSearch<SearchDocument>({
      fields: ['title', 'content', 'tags'],
      storeFields: ['conversationId', 'title', 'role'],
      // Unicode-aware tokenizer so Persian/Arabic words and code identifiers are indexed cleanly
      tokenize: (text) =>
        text
          .toLowerCase()
          .split(/[\s\p{P}\p{S}]+/u)
          .filter((token) => token.length > 0),
      searchOptions: {
        boost: { title: 3, tags: 2, content: 1 },
        prefix: true,
        fuzzy: 0.2,
      },
    });
  }

  rebuild(conversations: Conversation[], messages: MessageNode[]): void {
    this.engine.removeAll();
    this.contentById.clear();

    const docs: SearchDocument[] = [];
    const titleByConv = new Map<string, string>();

    for (const conv of conversations) {
      titleByConv.set(conv.id, conv.title);
      const docId = `conv:${conv.id}`;
      docs.push({
        id: docId,
        conversationId: conv.id,
        title: conv.title,
        content: '',
        role: 'conversation',
        tags: conv.tags.join(' '),
      });
      this.contentById.set(docId, conv.title);
    }

    for (const msg of messages) {
      if (!isDisplayableMessage(msg)) continue;
      const docId = `msg:${msg.id}`;
      docs.push({
        id: docId,
        conversationId: msg.conversationId,
        title: titleByConv.get(msg.conversationId) ?? '',
        content: msg.content,
        role: msg.role,
        tags: '',
      });
      this.contentById.set(docId, msg.content);
    }

    this.engine.addAll(docs);
  }

  /**
   * Returns best hit per conversation sorted by relevance score.
   */
  search(query: string, limit = 100): Map<string, SearchHit> {
    const trimmed = query.trim();
    const byConversation = new Map<string, SearchHit>();
    if (!trimmed) return byConversation;

    const results = this.engine.search(trimmed);
    for (const res of results) {
      const convId = String(res.conversationId);
      const existing = byConversation.get(convId);
      const rawText = this.contentById.get(String(res.id)) ?? '';
      const isMessage = String(res.id).startsWith('msg:');
      const snippet = buildSnippet(rawText, trimmed);

      if (!existing || res.score > existing.score) {
        byConversation.set(convId, {
          conversationId: convId,
          messageId: isMessage ? String(res.id).slice(4) : undefined,
          snippet,
          score: res.score,
        });
      }

      if (byConversation.size >= limit) break;
    }

    return byConversation;
  }
}

function buildSnippet(text: string, query: string, radius = 70): string {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  const lower = clean.toLowerCase();
  const firstTerm = query
    .toLowerCase()
    .split(/\s+/)
    .find((t) => t.length > 0);

  if (!firstTerm) return clean.slice(0, radius * 2);

  const idx = lower.indexOf(firstTerm);
  if (idx === -1) return clean.slice(0, radius * 2);

  const start = Math.max(0, idx - radius);
  const end = Math.min(clean.length, idx + firstTerm.length + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}
