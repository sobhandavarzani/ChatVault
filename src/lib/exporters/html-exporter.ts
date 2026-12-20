import type { ConversationBundle } from '../types';
import { reconstructActiveThread } from '../tree';
import { detectTextDirection } from '../direction';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Lightweight Markdown-to-HTML renderer for self-contained offline HTML archives
 * (no external CDN dependencies, prints cleanly to PDF).
 */
function renderBasicMarkdownToHtml(markdown: string): string {
  const codeBlocks: string[] = [];
  let text = markdown.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    const langAttr = lang ? ` class="lang-${escapeHtml(lang)}"` : '';
    codeBlocks.push(`<pre dir="ltr"><code${langAttr}>${escapeHtml(code)}</code></pre>`);
    return `@@CODEBLOCK_${idx}@@`;
  });

  text = escapeHtml(text);

  // Inline code
  text = text.replace(/`([^`\n]+)`/g, '<code dir="ltr">$1</code>');
  // Bold & italic
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Headings
  text = text.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  text = text.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  text = text.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  // Links
  text = text.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );

  // Paragraphs
  const paragraphs = text
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^@@CODEBLOCK_\d+@@$/.test(trimmed) || /^<h[1-3]>/.test(trimmed)) {
        return trimmed;
      }
      return `<p>${trimmed.replace(/\n/g, '<br />')}</p>`;
    })
    .join('\n');

  return paragraphs.replace(/@@CODEBLOCK_(\d+)@@/g, (_m, idx) => codeBlocks[Number(idx)] ?? '');
}

/**
 * Generates a standalone, print/PDF-ready HTML document for a conversation
 * with automatic per-message RTL/LTR support.
 */
export function exportConversationToHtml(
  bundle: ConversationBundle,
  activeLeafId?: string | null
): string {
  const { conversation, messages } = bundle;
  const thread = reconstructActiveThread(messages, activeLeafId ?? conversation.currentNodeId);
  const titleDir = detectTextDirection(conversation.title);

  const messagesHtml = thread
    .map(({ node }) => {
      const dir = detectTextDirection(node.content);
      const roleClass = node.role === 'user' ? 'msg-user' : 'msg-assistant';
      const roleLabel =
        node.role === 'user'
          ? 'User'
          : node.metadata?.modelSlug
            ? `Assistant (${escapeHtml(node.metadata.modelSlug)})`
            : 'Assistant';
      const timestamp = new Date(node.createdAt).toLocaleString();
      const bodyHtml = renderBasicMarkdownToHtml(node.content);

      const citationsHtml =
        node.metadata?.citations && node.metadata.citations.length > 0
          ? `<div class="citations"><strong>Sources:</strong><ul>${node.metadata.citations
              .map(
                (c) =>
                  `<li><a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title)}</a></li>`
              )
              .join('')}</ul></div>`
          : '';

      return `
      <article class="message ${roleClass}" dir="${dir}">
        <header class="msg-header" dir="ltr">
          <span class="role">${roleLabel}</span>
          <time>${escapeHtml(timestamp)}</time>
        </header>
        <div class="msg-body">${bodyHtml}</div>
        ${citationsHtml}
      </article>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(conversation.title)} — ChatVault Archive</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Vazirmatn, Tahoma, sans-serif;
      max-width: 860px;
      margin: 0 auto;
      padding: 32px 20px;
      line-height: 1.7;
      color: #111827;
      background: #f9fafb;
    }
    header.doc-header {
      border-bottom: 1px solid #e5e7eb;
      padding-bottom: 16px;
      margin-bottom: 24px;
    }
    header.doc-header h1 { margin: 0 0 8px 0; font-size: 1.6rem; }
    .meta { font-size: 0.85rem; color: #6b7280; }
    .message {
      background: #ffffff;
      border: 1px solid #e5e7eb;
      border-radius: 12px;
      padding: 16px 20px;
      margin-bottom: 16px;
      page-break-inside: avoid;
    }
    .msg-user { background: #ecfdf5; border-color: #a7f3d0; }
    .msg-header {
      display: flex;
      justify-content: space-between;
      font-size: 0.8rem;
      color: #6b7280;
      margin-bottom: 8px;
      font-weight: 600;
    }
    pre {
      background: #111827;
      color: #f3f4f6;
      padding: 12px 14px;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 0.88rem;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      background: rgba(107, 114, 128, 0.14);
      padding: 2px 5px;
      border-radius: 4px;
      font-size: 0.9em;
    }
    pre code { background: transparent; padding: 0; }
    .citations { margin-top: 12px; font-size: 0.85rem; border-top: 1px dashed #e5e7eb; padding-top: 8px; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .message { box-shadow: none; }
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <h1 dir="${titleDir}">${escapeHtml(conversation.title)}</h1>
    <div class="meta">
      ID: ${escapeHtml(conversation.id)} · Created: ${escapeHtml(new Date(conversation.createdAt).toLocaleString())} · Exported by ChatVault
    </div>
  </header>
  <main>
    ${messagesHtml}
  </main>
</body>
</html>`;
}
