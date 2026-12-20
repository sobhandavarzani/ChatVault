import { useMemo, useState } from 'react';
import { Check, Copy, Download, Sparkles, X } from 'lucide-react';
import type { AppLocale, ConversationBundle } from '@/lib/types';
import type { TranslationDictionary } from '@/lib/i18n/en';
import {
  generateContextHandoff,
  sanitizeFilename,
  triggerTextDownload,
} from '@/lib/exporters';

interface HandoffModalProps {
  bundle: ConversationBundle;
  activeLeafId?: string | null;
  defaultLocale: AppLocale;
  t: TranslationDictionary;
  onClose: () => void;
}

export function HandoffModal({
  bundle,
  activeLeafId,
  defaultLocale,
  t,
  onClose,
}: HandoffModalProps) {
  const [promptLocale, setPromptLocale] = useState<AppLocale>(defaultLocale);
  const [maxMessages, setMaxMessages] = useState<number>(0);
  const [customInstruction, setCustomInstruction] = useState('');
  const [copied, setCopied] = useState(false);

  const generated = useMemo(
    () =>
      generateContextHandoff(bundle, {
        promptLocale,
        maxMessages,
        customInstruction,
        activeLeafId,
      }),
    [bundle, promptLocale, maxMessages, customInstruction, activeLeafId]
  );

  const handleCopy = async () => {
    await navigator.clipboard.writeText(generated);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const filename = `handoff_${sanitizeFilename(bundle.conversation.title)}.md`;
    triggerTextDownload(generated, filename, 'text/markdown;charset=utf-8');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">{t.handoffTitle}</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{t.handoffDesc}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label={t.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Options */}
        <div className="grid grid-cols-1 gap-3 border-b border-zinc-200 bg-zinc-50/70 px-5 py-3.5 sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-950/50">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              {t.handoffPromptLang}
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setPromptLocale('en')}
                className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  promptLocale === 'en'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setPromptLocale('fa')}
                className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  promptLocale === 'fa'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300'
                }`}
              >
                فارسی
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              {t.handoffScope}
            </label>
            <select
              value={maxMessages}
              onChange={(e) => setMaxMessages(Number(e.target.value))}
              className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900"
            >
              <option value={0}>{t.handoffAllMessages}</option>
              <option value={10}>{t.handoffLastN(10)}</option>
              <option value={20}>{t.handoffLastN(20)}</option>
              <option value={40}>{t.handoffLastN(40)}</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-zinc-600 dark:text-zinc-400">
              {t.handoffCustomNote}
            </label>
            <input
              type="text"
              value={customInstruction}
              onChange={(e) => setCustomInstruction(e.target.value)}
              placeholder={t.handoffCustomNotePlaceholder}
              className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900"
            />
          </div>
        </div>

        {/* Live Preview */}
        <div className="flex-1 overflow-y-auto p-5">
          <pre
            dir={promptLocale === 'fa' ? 'rtl' : 'ltr'}
            className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 font-mono text-xs leading-relaxed text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200"
          >
            {generated}
          </pre>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-200 px-5 py-3.5 dark:border-zinc-800">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
            <span>{copied ? t.copied : t.copyToClipboard}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Download className="h-4 w-4" />
            <span>{t.downloadHandoffMd}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
