import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';
import { detectTextDirection } from '@/lib/direction';
import type { TranslationDictionary } from '@/lib/i18n/en';

interface MarkdownRendererProps {
  content: string;
  t: TranslationDictionary;
}

function extractTextFromChildren(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextFromChildren).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromChildren(node.props.children);
  }
  return '';
}

function CodeBlock({
  className,
  children,
  t,
}: {
  className?: string;
  children?: React.ReactNode;
  t: TranslationDictionary;
}) {
  const [copied, setCopied] = useState(false);
  const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(className ?? '');
  const language = langMatch ? langMatch[1] : 'code';

  const handleCopy = async () => {
    const raw = extractTextFromChildren(children).replace(/\n$/, '');
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div
      dir="ltr"
      className="my-3 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 text-left shadow-sm"
    >
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-3.5 py-1.5 text-xs text-zinc-400">
        <span className="font-mono font-medium lowercase text-zinc-300">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="no-print inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? t.copied : t.copyCode}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed">
        <code className={className}>{children}</code>
      </pre>
    </div>
  );
}

export function MarkdownRenderer({ content, t }: MarkdownRendererProps) {
  const overallDir = detectTextDirection(content);

  return (
    <div dir={overallDir} className="cv-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre({ children }) {
            // Unwrap the inner <code> element into our styled CodeBlock
            if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(children)) {
              return (
                <CodeBlock className={children.props.className} t={t}>
                  {children.props.children}
                </CodeBlock>
              );
            }
            return <pre dir="ltr">{children}</pre>;
          },
          a({ href, children, ...props }) {
            return (
              <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
                {children}
              </a>
            );
          },
          p({ children, ...props }) {
            const text = extractTextFromChildren(children);
            const pDir = detectTextDirection(text);
            return (
              <p dir={pDir} {...props}>
                {children}
              </p>
            );
          },
          li({ children, ...props }) {
            const text = extractTextFromChildren(children);
            const liDir = detectTextDirection(text);
            return (
              <li dir={liDir} {...props}>
                {children}
              </li>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
