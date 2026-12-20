import { describe, expect, it } from 'vitest';
import type { ConversationBundle } from '@/lib/types';
import {
  buildZipBase64DataUrl,
  exportBundlesToJson,
  exportConversationToHtml,
  exportConversationToMarkdown,
  generateContextHandoff,
  parseImportedBackupJson,
} from '@/lib/exporters';

const sampleBundle: ConversationBundle = {
  conversation: {
    id: 'conv-exp-1',
    title: 'TypeScript Architecture',
    createdAt: 1730000000000,
    updatedAt: 1730000600000,
    lastSyncedAt: 1730000600000,
    currentNodeId: 'm2',
    modelSlug: 'gpt-4o',
    isArchived: false,
    tags: ['dev', 'extension'],
    messageCount: 2,
  },
  messages: [
    {
      id: 'm1',
      conversationId: 'conv-exp-1',
      parentId: null,
      childrenIds: ['m2'],
      role: 'user',
      content: 'چطور یک اکستنشن محلی بسازیم؟',
      contentType: 'text',
      createdAt: 1730000000000,
    },
    {
      id: 'm2',
      conversationId: 'conv-exp-1',
      parentId: 'm1',
      childrenIds: [],
      role: 'assistant',
      content: 'Use **WXT** and `Dexie.js`:\n\n```ts\nconst db = new Dexie("ChatGPTLocalBackup");\n```',
      contentType: 'text',
      createdAt: 1730000500000,
      metadata: {
        modelSlug: 'gpt-4o',
        citations: [{ title: 'Dexie Docs', url: 'https://dexie.org' }],
      },
    },
  ],
};

describe('Exporters', () => {
  it('round-trips lossless JSON backup export & import', () => {
    const json = exportBundlesToJson([sampleBundle]);
    const imported = parseImportedBackupJson(json);
    expect(imported.conversationCount).toBe(1);
    expect(imported.conversations[0].conversation.id).toBe('conv-exp-1');
    expect(imported.conversations[0].messages).toHaveLength(2);
  });

  it('exports clean Markdown with YAML frontmatter and citations', () => {
    const md = exportConversationToMarkdown(sampleBundle);
    expect(md).toContain('title: "TypeScript Architecture"');
    expect(md).toContain('## User');
    expect(md).toContain('## Assistant (gpt-4o)');
    expect(md).toContain('[Dexie Docs](https://dexie.org)');
  });

  it('exports standalone printable HTML with per-message RTL/LTR', () => {
    const html = exportConversationToHtml(sampleBundle);
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('dir="ltr"');
    expect(html).toContain('TypeScript Architecture');
  });

  it('generates Persian and English Context Handoff packages', () => {
    const faHandoff = generateContextHandoff(sampleBundle, {
      promptLocale: 'fa',
      customInstruction: 'روی بخش IndexedDB تمرکز کن.',
    });
    expect(faHandoff).toContain('سابقه کامل گفتگوی قبلی');
    expect(faHandoff).toContain('روی بخش IndexedDB تمرکز کن.');
    expect(faHandoff).toContain('### [1] User');

    const enHandoff = generateContextHandoff(sampleBundle, {
      promptLocale: 'en',
      maxMessages: 1,
    });
    expect(enHandoff).toContain('1 earlier message(s) omitted');
    expect(enHandoff).toContain('### [1] Assistant');
  });

  it('builds a valid base64 ZIP data URL', async () => {
    const { dataUrl, filename } = await buildZipBase64DataUrl([sampleBundle]);
    expect(filename.endsWith('.zip')).toBe(true);
    expect(dataUrl.startsWith('data:application/zip;base64,')).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(200);
  });
});
