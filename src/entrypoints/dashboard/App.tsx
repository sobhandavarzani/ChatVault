import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Archive,
  ArchiveRestore,
  Bot,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  Globe,
  Link as LinkIcon,
  MessageSquare,
  Moon,
  Paperclip,
  Plus,
  Printer,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  db,
  deleteConversation,
  getAllConversationBundles,
  setExtensionSetting,
  toggleConversationArchive,
  updateConversationTags,
} from '@/lib/db';
import { reconstructActiveThread } from '@/lib/tree';
import { LocalSearchIndex } from '@/lib/search';
import { detectTextDirection } from '@/lib/direction';
import { formatRelativeTime, useAppSettings } from '@/lib/i18n';
import {
  buildZipBlob,
  exportBundlesToJson,
  exportConversationToHtml,
  exportConversationToMarkdown,
  sanitizeFilename,
  triggerBlobDownload,
  triggerTextDownload,
} from '@/lib/exporters';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';
import { BranchNavigator } from '@/components/BranchNavigator';
import { HandoffModal } from '@/components/HandoffModal';
import { SettingsModal } from '@/components/SettingsModal';
import type { ConversationBundle } from '@/lib/types';

type FilterTab = 'all' | 'active' | 'archived';

function getChatIdFromHash(): string | null {
  const hash = window.location.hash;
  const match = hash.match(/chat=([^&]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export default function DashboardApp() {
  const { settings, locale, t, isDark, setLocale, setTheme } = useAppSettings();

  const [selectedId, setSelectedId] = useState<string | null>(() => getChatIdFromHash());
  const [activeLeafOverride, setActiveLeafOverride] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [newTagInput, setNewTagInput] = useState('');
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showHandoff, setShowHandoff] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  const exportMenuRef = useRef<HTMLDivElement>(null);
  const searchEngineRef = useRef(new LocalSearchIndex());

  // Reactive queries against IndexedDB
  const conversations = useLiveQuery(
    () => db.conversations.orderBy('updatedAt').reverse().toArray(),
    []
  );
  const allMessages = useLiveQuery(() => db.messages.toArray(), []);

  // Rebuild MiniSearch full-text index whenever DB changes
  const searchIndexVersion = useMemo(() => {
    if (!conversations || !allMessages) return 0;
    searchEngineRef.current.rebuild(conversations, allMessages);
    return conversations.length + allMessages.length + (settings.lastSyncAt ?? 0);
  }, [conversations, allMessages, settings.lastSyncAt]);

  // Listen for hash changes
  useEffect(() => {
    const onHash = () => {
      const id = getChatIdFromHash();
      if (id) setSelectedId(id);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Close export dropdown on outside click
  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  // Reset branch override when switching conversations
  useEffect(() => {
    setActiveLeafOverride(null);
    setShowExportMenu(false);
  }, [selectedId]);

  // Collect all unique tags
  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations ?? []) {
      for (const tag of c.tags) set.add(tag);
    }
    return Array.from(set).sort();
  }, [conversations]);

  // Full-text search hits
  const searchHits = useMemo(() => {
    void searchIndexVersion;
    if (!searchQuery.trim()) return null;
    return searchEngineRef.current.search(searchQuery);
  }, [searchQuery, searchIndexVersion]);

  // Filtered sidebar conversation list
  const filteredConversations = useMemo(() => {
    const list = conversations ?? [];
    const filtered = list.filter((c) => {
      if (filterTab === 'active' && c.isArchived) return false;
      if (filterTab === 'archived' && !c.isArchived) return false;
      if (selectedTag && !c.tags.includes(selectedTag)) return false;
      if (searchHits && !searchHits.has(c.id)) return false;
      return true;
    });

    if (searchHits) {
      return [...filtered].sort((a, b) => {
        const scoreA = searchHits.get(a.id)?.score ?? 0;
        const scoreB = searchHits.get(b.id)?.score ?? 0;
        return scoreB - scoreA;
      });
    }
    return filtered;
  }, [conversations, filterTab, selectedTag, searchHits]);

  // Auto-select first conversation if none selected
  useEffect(() => {
    if (!selectedId && filteredConversations.length > 0) {
      setSelectedId(filteredConversations[0].id);
    }
  }, [selectedId, filteredConversations]);

  // Active conversation + messages
  const activeConversation = useMemo(
    () => (conversations ?? []).find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId]
  );

  const activeMessages = useLiveQuery(
    async () => {
      if (!selectedId) return [];
      return db.messages.where('conversationId').equals(selectedId).toArray();
    },
    [selectedId],
    []
  );

  const activeThread = useMemo(() => {
    if (!activeConversation) return [];
    return reconstructActiveThread(
      activeMessages,
      activeLeafOverride ?? activeConversation.currentNodeId
    );
  }, [activeConversation, activeMessages, activeLeafOverride]);

  const activeBundle: ConversationBundle | null = useMemo(() => {
    if (!activeConversation) return null;
    return { conversation: activeConversation, messages: activeMessages };
  }, [activeConversation, activeMessages]);

  const handleSelectConversation = (id: string) => {
    setSelectedId(id);
    window.history.replaceState(null, '', `#chat=${encodeURIComponent(id)}`);
  };

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !newTagInput.trim()) return;
    await updateConversationTags(activeConversation.id, [
      ...activeConversation.tags,
      newTagInput.trim(),
    ]);
    setNewTagInput('');
  };

  const handleRemoveTag = async (tag: string) => {
    if (!activeConversation) return;
    await updateConversationTags(
      activeConversation.id,
      activeConversation.tags.filter((tItem) => tItem !== tag)
    );
  };

  const handleDeleteConversation = async () => {
    if (!activeConversation) return;
    if (!window.confirm(t.deleteConfirm)) return;
    const idToDelete = activeConversation.id;
    await deleteConversation(idToDelete);
    setSelectedId(null);
  };

  const handleToggleArchive = async () => {
    if (!activeConversation) return;
    await toggleConversationArchive(activeConversation.id);
  };

  const handleCopyMessage = async (msgId: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedMsgId(msgId);
    setTimeout(() => setCopiedMsgId(null), 1600);
  };

  const handleExportCurrent = (kind: 'md' | 'md-all' | 'json' | 'html') => {
    if (!activeBundle) return;
    const base = sanitizeFilename(activeBundle.conversation.title);
    const leaf = activeLeafOverride ?? activeBundle.conversation.currentNodeId;

    if (kind === 'md') {
      const md = exportConversationToMarkdown(activeBundle, { activeLeafId: leaf });
      triggerTextDownload(md, `${base}.md`, 'text/markdown;charset=utf-8');
    } else if (kind === 'md-all') {
      const md = exportConversationToMarkdown(activeBundle, { includeAllBranches: true });
      triggerTextDownload(md, `${base}_all_branches.md`, 'text/markdown;charset=utf-8');
    } else if (kind === 'json') {
      const json = exportBundlesToJson([activeBundle]);
      triggerTextDownload(json, `${base}.json`, 'application/json;charset=utf-8');
    } else if (kind === 'html') {
      const html = exportConversationToHtml(activeBundle, leaf);
      triggerTextDownload(html, `${base}.html`, 'text/html;charset=utf-8');
    }
    setShowExportMenu(false);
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
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Sidebar */}
      <aside className="no-print flex w-80 shrink-0 flex-col border-e border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900/95">
        {/* Sidebar Brand Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3.5 dark:border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <h1 className="text-sm font-bold leading-none">{t.appName}</h1>
              <p className="mt-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                {t.localFirstBadge}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setLocale(locale === 'en' ? 'fa' : 'en')}
              title={t.language}
              className="rounded-lg p-1.5 text-xs font-semibold text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Globe className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              title={t.theme}
              className="rounded-lg p-1.5 text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              title={t.settings}
              className="rounded-lg p-1.5 text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Full-Text Search */}
        <div className="border-b border-zinc-200 p-3 dark:border-zinc-800">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pe-8 ps-9 text-xs outline-none transition focus:border-emerald-500 focus:bg-white dark:border-zinc-700 dark:bg-zinc-950 dark:focus:bg-zinc-900"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Filter Tabs */}
          <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-0.5 text-[11px] font-medium dark:bg-zinc-950">
            {(['all', 'active', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterTab(tab)}
                className={`rounded-md py-1 transition ${
                  filterTab === tab
                    ? 'bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-700 dark:text-zinc-400'
                }`}
              >
                {tab === 'all' ? t.filterAll : tab === 'active' ? t.filterActive : t.filterArchived}
              </button>
            ))}
          </div>

          {/* Tag Pills */}
          {allTags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setSelectedTag(null)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                  selectedTag === null
                    ? 'bg-emerald-600 text-white'
                    : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                }`}
              >
                {t.allTags}
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                    selectedTag === tag
                      ? 'bg-emerald-600 text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                  }`}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto p-2">
          {filteredConversations.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
              {searchQuery ? t.noSearchResults : t.noChatsYet}
            </div>
          ) : (
            <ul className="space-y-1">
              {filteredConversations.map((conv) => {
                const isSelected = conv.id === selectedId;
                const hit = searchHits?.get(conv.id);
                return (
                  <li key={conv.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectConversation(conv.id)}
                      className={`w-full rounded-xl px-3 py-2.5 text-start transition ${
                        isSelected
                          ? 'bg-emerald-500/12 text-emerald-950 ring-1 ring-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-50'
                          : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          dir={detectTextDirection(conv.title)}
                          className="line-clamp-1 text-xs font-semibold"
                        >
                          {conv.title}
                        </span>
                        {conv.isArchived && (
                          <Archive className="mt-0.5 h-3 w-3 shrink-0 text-zinc-400" />
                        )}
                      </div>

                      {hit?.snippet && (
                        <p
                          dir={detectTextDirection(hit.snippet)}
                          className="mt-1 line-clamp-2 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-zinc-700 dark:text-zinc-300"
                        >
                          {hit.snippet}
                        </p>
                      )}

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-500 dark:text-zinc-400">
                        <span>
                          {conv.messageCount} {t.messages}
                        </span>
                        <span>{formatRelativeTime(conv.updatedAt, t)}</span>
                      </div>

                      {conv.tags.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {conv.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-zinc-200/70 px-1.5 py-0.5 text-[9px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Sidebar Footer */}
        <div className="border-t border-zinc-200 p-3 dark:border-zinc-800">
          <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>
              {(conversations ?? []).length} {t.conversations}
            </span>
            <span>
              {t.lastSync}: {formatRelativeTime(settings.lastSyncAt, t)}
            </span>
          </div>
          <button
            type="button"
            disabled={exportingZip || (conversations?.length ?? 0) === 0}
            onClick={handleDownloadAllZip}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-45 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exportingZip ? t.exporting : t.downloadAllZip}</span>
          </button>
        </div>
      </aside>

      {/* Main Reader Pane */}
      <main className="flex flex-1 flex-col overflow-hidden">
        {!activeConversation ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
              <MessageSquare className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-lg font-bold">{t.selectChatPrompt}</h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              {(conversations?.length ?? 0) === 0 ? t.noChatsHint : t.selectChatSub}
            </p>
          </div>
        ) : (
          <>
            {/* Conversation Header */}
            <header className="border-b border-zinc-200 bg-white px-6 py-3.5 dark:border-zinc-800 dark:bg-zinc-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2
                    dir={detectTextDirection(activeConversation.title)}
                    className="truncate text-base font-bold"
                  >
                    {activeConversation.title}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {activeConversation.modelSlug && (
                      <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        {activeConversation.modelSlug}
                      </span>
                    )}
                    <span>
                      {t.updated}: {new Date(activeConversation.updatedAt).toLocaleString()}
                    </span>
                    <span>
                      {activeThread.length} {t.messages}
                    </span>
                  </div>
                </div>

                {/* Action Bar */}
                <div className="no-print flex flex-wrap items-center gap-2">
                  {/* Context Handoff CTA */}
                  <button
                    type="button"
                    onClick={() => setShowHandoff(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{t.handoffButton}</span>
                  </button>

                  {/* Export Dropdown */}
                  <div ref={exportMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setShowExportMenu((v) => !v)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{t.export}</span>
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>

                    {showExportMenu && (
                      <div className="absolute end-0 z-30 mt-1.5 w-56 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
                        <button
                          type="button"
                          onClick={() => handleExportCurrent('md')}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <FileText className="h-3.5 w-3.5 text-emerald-600" />
                          <span>{t.exportMarkdown}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportCurrent('md-all')}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <FileText className="h-3.5 w-3.5 text-teal-600" />
                          <span>{t.exportMarkdownAllBranches}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportCurrent('json')}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <FileJson className="h-3.5 w-3.5 text-amber-500" />
                          <span>{t.exportJson}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportCurrent('html')}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <FileCode2 className="h-3.5 w-3.5 text-blue-500" />
                          <span>{t.exportHtml}</span>
                        </button>
                        <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                        <button
                          type="button"
                          onClick={() => {
                            setShowExportMenu(false);
                            window.print();
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <Printer className="h-3.5 w-3.5 text-zinc-500" />
                          <span>{t.printPdf}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Archive & Delete */}
                  <button
                    type="button"
                    onClick={handleToggleArchive}
                    title={activeConversation.isArchived ? t.unarchive : t.archive}
                    className="rounded-xl border border-zinc-200 p-2 text-zinc-600 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    {activeConversation.isArchived ? (
                      <ArchiveRestore className="h-3.5 w-3.5" />
                    ) : (
                      <Archive className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteConversation}
                    title={t.deleteChat}
                    className="rounded-xl border border-zinc-200 p-2 text-zinc-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-rose-800 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Inline Tag Bar */}
              <div className="no-print mt-2.5 flex flex-wrap items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-zinc-400" />
                {activeConversation.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    #{tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      className="hover:text-rose-500"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                <form onSubmit={handleAddTag} className="inline-flex items-center">
                  <input
                    type="text"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    placeholder={t.addTag}
                    className="w-28 rounded-full border border-dashed border-zinc-300 bg-transparent px-2.5 py-0.5 text-[11px] outline-none focus:border-emerald-500 dark:border-zinc-700"
                  />
                  {newTagInput.trim() && (
                    <button
                      type="submit"
                      className="ms-1 rounded-full bg-emerald-600 p-0.5 text-white"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  )}
                </form>
              </div>
            </header>

            {/* Message Timeline */}
            <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
              <div className="mx-auto max-w-3xl space-y-5">
                {activeThread.map(({ node, branch }) => {
                  const isUser = node.role === 'user';
                  return (
                    <article
                      key={node.id}
                      className={`rounded-2xl border p-4 sm:p-5 ${
                        isUser
                          ? 'border-emerald-500/25 bg-emerald-50/70 dark:border-emerald-500/20 dark:bg-emerald-950/20'
                          : 'border-zinc-200 bg-white shadow-2xs dark:border-zinc-800 dark:bg-zinc-900'
                      }`}
                    >
                      {/* Message Top Meta */}
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <div
                            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
                              isUser
                                ? 'bg-emerald-600 text-white'
                                : 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                            }`}
                          >
                            {isUser ? (
                              <User className="h-4 w-4" />
                            ) : (
                              <Bot className="h-4 w-4" />
                            )}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold">
                                {isUser
                                  ? t.roleUser
                                  : node.role === 'tool'
                                    ? t.roleTool
                                    : t.roleAssistant}
                              </span>
                              {node.metadata?.modelSlug && !isUser && (
                                <span className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                                  {node.metadata.modelSlug}
                                </span>
                              )}
                            </div>
                            <time className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                              {new Date(node.createdAt).toLocaleString()}
                            </time>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <BranchNavigator
                            branch={branch}
                            tooltip={t.branchesTooltip}
                            onSelectBranch={(nodeId) => setActiveLeafOverride(nodeId)}
                          />
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(node.id, node.content)}
                            className="no-print inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                          >
                            {copiedMsgId === node.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-500" />
                                <span>{t.copied}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                <span>{t.copyMessage}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Attachments */}
                      {node.metadata?.attachments && node.metadata.attachments.length > 0 && (
                        <div className="mb-3 flex flex-wrap gap-1.5">
                          {node.metadata.attachments.map((att, idx) => (
                            <span
                              key={`${att.name}-${idx}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                            >
                              <Paperclip className="h-3 w-3" />
                              <span>{att.name}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Body Markdown */}
                      <MarkdownRenderer content={node.content} t={t} />

                      {/* Citations */}
                      {node.metadata?.citations && node.metadata.citations.length > 0 && (
                        <div className="mt-4 border-t border-zinc-200/80 pt-3 dark:border-zinc-800">
                          <div className="mb-1.5 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                            {t.sources}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {node.metadata.citations.map((cite) => (
                              <a
                                key={cite.url}
                                href={cite.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-xs items-center gap-1 truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] text-emerald-700 transition hover:border-emerald-400 dark:border-zinc-700 dark:bg-zinc-800 dark:text-emerald-400"
                              >
                                <LinkIcon className="h-3 w-3 shrink-0" />
                                <span className="truncate">{cite.title}</span>
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </main>

      {/* Modals */}
      {showHandoff && activeBundle && (
        <HandoffModal
          bundle={activeBundle}
          activeLeafId={activeLeafOverride ?? activeBundle.conversation.currentNodeId}
          defaultLocale={locale}
          t={t}
          onClose={() => setShowHandoff(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          t={t}
          onClose={() => setShowSettings(false)}
          onLocaleChange={setLocale}
          onThemeChange={setTheme}
        />
      )}
    </div>
  );
}
