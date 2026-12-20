import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  FileJson,
  FileText,
  Globe,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  db,
  getAllConversationBundles,
  getConversationBundle,
  setExtensionSetting,
} from '@/lib/db';
import { formatRelativeTime, useAppSettings } from '@/lib/i18n';
import {
  buildZipBlob,
  exportBundlesToJson,
  exportConversationToMarkdown,
  sanitizeFilename,
  triggerBlobDownload,
  triggerTextDownload,
} from '@/lib/exporters';
import { detectTextDirection } from '@/lib/direction';

export default function PopupApp() {
  const { settings, locale, t, setLocale } = useAppSettings();
  const [exportingZip, setExportingZip] = useState(false);
  const [exportToast, setExportToast] = useState<string | null>(null);
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [isChatGptTab, setIsChatGptTab] = useState(false);
  const [activeTabConvId, setActiveTabConvId] = useState<string | null>(null);
  const [syncingMode, setSyncingMode] = useState<'current' | 'recent' | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const stats = useLiveQuery(async () => {
    const [conversationCount, messageCount, recent] = await Promise.all([
      db.conversations.count(),
      db.nodes.count(),
      db.conversations.orderBy('updatedAt').reverse().limit(4).toArray(),
    ]);
    return { conversationCount, messageCount, recent };
  }, []);

  const currentTabConversation = useLiveQuery(async () => {
    if (!activeTabConvId) return null;
    return (await db.conversations.get(activeTabConvId)) ?? null;
  }, [activeTabConvId]);

  useEffect(() => {
    browser.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        const tab = tabs[0];
        if (!tab?.url) return;
        const onChatGpt = /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\//i.test(tab.url);
        setIsChatGptTab(onChatGpt);
        setActiveTabId(tab.id ?? null);
        const match = tab.url.match(/\/(?:g\/[^/]+\/)?c\/([0-9a-zA-Z_-]{8,})/i);
        if (match) {
          setActiveTabConvId(match[1]);
        }
      })
      .catch(() => {});
  }, []);

  const openDashboard = (conversationId?: string) => {
    const base = browser.runtime.getURL('/dashboard.html');
    const url = conversationId ? `${base}#chat=${encodeURIComponent(conversationId)}` : base;
    void browser.tabs.create({ url });
  };

  const handleSync = async (mode: 'current' | 'recent') => {
    if (!activeTabId || syncingMode) return;
    setSyncingMode(mode);
    setSyncFeedback(null);
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'SYNC_TAB_CHAT',
        payload: { tabId: activeTabId, mode, limit: mode === 'recent' ? 20 : undefined },
      })) as { ok?: boolean; syncedCount?: number } | undefined;

      if (res?.ok && (res.syncedCount ?? 0) > 0) {
        setSyncFeedback({ ok: true, text: t.syncedCountMsg(res.syncedCount ?? 1) });
      } else {
        setSyncFeedback({ ok: false, text: t.syncFailedMsg });
      }
    } catch {
      setSyncFeedback({ ok: false, text: t.syncFailedMsg });
    } finally {
      setSyncingMode(null);
      setTimeout(() => setSyncFeedback(null), 4000);
    }
  };

  const handleDownloadAllZip = async () => {
    if (exportingZip) return;
    setExportingZip(true);
    try {
      const bundles = await getAllConversationBundles();
      if (bundles.length === 0) return;
      const { blob, filename } = await buildZipBlob(bundles);
      triggerBlobDownload(blob, filename);
      await setExtensionSetting('lastExportAt', Date.now());
      setExportToast(t.exportSuccess);
      setTimeout(() => setExportToast(null), 2500);
    } finally {
      setExportingZip(false);
    }
  };

  const handleExportCurrent = async (format: 'md' | 'json') => {
    if (!activeTabConvId) return;
    const bundle = await getConversationBundle(activeTabConvId);
    if (!bundle) return;
    const base = sanitizeFilename(bundle.conversation.title);
    if (format === 'md') {
      const md = exportConversationToMarkdown(bundle);
      triggerTextDownload(md, `${base}.md`, 'text/markdown;charset=utf-8');
    } else {
      const json = exportBundlesToJson([bundle]);
      triggerTextDownload(json, `${base}.json`, 'application/json;charset=utf-8');
    }
    setExportToast(t.exportSuccess);
    setTimeout(() => setExportToast(null), 2000);
  };

  const toggleCapture = async () => {
    await setExtensionSetting('captureEnabled', !settings.captureEnabled);
  };

  return (
    <div className="flex min-h-[440px] flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
            <ShieldCheck className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm font-bold leading-none">{t.appName}</h1>
              <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                v{browser.runtime.getManifest().version}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              {t.appTagline}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setLocale(locale === 'en' ? 'fa' : 'en')}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          title={t.language}
        >
          <Globe className="h-3.5 w-3.5" />
          <span>{locale === 'en' ? 'فا' : 'EN'}</span>
        </button>
      </header>

      <main className="flex flex-1 flex-col gap-3 p-3.5">
        {/* Live Capture Status + Metrics */}
        <section className="rounded-xl border border-zinc-200 bg-white p-3 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  settings.captureEnabled
                    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                    : 'bg-amber-400'
                }`}
              />
              <span className="text-xs font-semibold">
                {settings.captureEnabled ? t.statusActive : t.statusPaused}
              </span>
            </div>
            <button
              type="button"
              onClick={toggleCapture}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              {settings.captureEnabled ? (
                <>
                  <Pause className="h-3 w-3" />
                  <span>{t.pauseCapture}</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  <span>{t.resumeCapture}</span>
                </>
              )}
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-950/70">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {t.conversations}
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums">
                {stats?.conversationCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-950/70">
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {t.messages}
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums">
                {stats?.messageCount ?? 0}
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>
              {t.lastSync}:{' '}
              <strong className="text-zinc-700 dark:text-zinc-200">
                {formatRelativeTime(settings.lastSyncAt, t)}
              </strong>
            </span>
            <span className="text-emerald-600 dark:text-emerald-400">
              {t.localFirstBadge}
            </span>
          </div>
        </section>

        {/* On-Demand Sync Controls when on chatgpt.com */}
        {isChatGptTab && (
          <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                {t.currentChatDetected}
              </span>
            </div>

            {currentTabConversation && (
              <div
                dir={detectTextDirection(currentTabConversation.title)}
                className="mt-0.5 truncate text-xs font-bold"
              >
                {currentTabConversation.title}
              </div>
            )}

            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {activeTabConvId && (
                <button
                  type="button"
                  disabled={syncingMode !== null}
                  onClick={() => handleSync('current')}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2 py-1.5 text-[11px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncingMode === 'current' ? 'animate-spin' : ''}`}
                  />
                  <span>{syncingMode === 'current' ? t.syncing : t.syncCurrentChat}</span>
                </button>
              )}
              <button
                type="button"
                disabled={syncingMode !== null}
                onClick={() => handleSync('recent')}
                className={`${activeTabConvId ? '' : 'col-span-2'} inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/35 bg-white px-2 py-1.5 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-60 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-zinc-800`}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingMode === 'recent' ? 'animate-spin' : ''}`}
                />
                <span>{syncingMode === 'recent' ? t.syncing : t.syncRecentChats}</span>
              </button>
            </div>

            {syncFeedback && (
              <p
                className={`mt-2 text-[11px] font-medium ${
                  syncFeedback.ok
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {syncFeedback.text}
              </p>
            )}

            {currentTabConversation && (
              <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-emerald-500/15 pt-2">
                <button
                  type="button"
                  onClick={() => handleExportCurrent('md')}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-zinc-800"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Markdown</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportCurrent('json')}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/30 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-zinc-800"
                >
                  <FileJson className="h-3.5 w-3.5" />
                  <span>JSON</span>
                </button>
              </div>
            )}
          </section>
        )}

        {/* Recent Backups */}
        <section className="flex-1 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              {t.recentChats}
            </h2>
          </div>

          {!stats || stats.recent.length === 0 ? (
            <div className="py-4 text-center">
              <MessageSquare className="mx-auto h-6 w-6 text-zinc-300 dark:text-zinc-700" />
              <p className="mt-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                {t.noChatsYet}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                {t.noChatsHint}
              </p>
            </div>
          ) : (
            <ul className="space-y-1">
              {stats.recent.map((conv) => (
                <li key={conv.id}>
                  <button
                    type="button"
                    onClick={() => openDashboard(conv.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-start transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        dir={detectTextDirection(conv.title)}
                        className="truncate text-xs font-medium"
                      >
                        {conv.title}
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                        {conv.messageCount} {t.messages} · {formatRelativeTime(conv.updatedAt, t)}
                      </div>
                    </div>
                    {conv.isArchived && (
                      <Archive className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Primary Actions */}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => openDashboard()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <ExternalLink className="h-4 w-4" />
            <span>{t.openDashboard}</span>
          </button>

          <button
            type="button"
            disabled={exportingZip || (stats?.conversationCount ?? 0) === 0}
            onClick={handleDownloadAllZip}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-semibold text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
          >
            {exportToast ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>{exportToast}</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                <span>{exportingZip ? t.exporting : t.downloadAllZip}</span>
              </>
            )}
          </button>
        </div>
      </main>
    </div>
  );
}
