import React, { useRef, useState } from 'react';
import { ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import type {
  AppLocale,
  AppTheme,
  AutoBackupSchedule,
  ExtensionSettings,
} from '@/lib/types';
import type { TranslationDictionary } from '@/lib/i18n/en';
import {
  clearAllBackups,
  importBackupEnvelope,
  setExtensionSetting,
} from '@/lib/db';
import { parseImportedBackupJson } from '@/lib/exporters';

interface SettingsModalProps {
  settings: ExtensionSettings;
  t: TranslationDictionary;
  onClose: () => void;
  onLocaleChange: (locale: AppLocale) => void;
  onThemeChange: (theme: AppTheme) => void;
}

export function SettingsModal({
  settings,
  t,
  onClose,
  onLocaleChange,
  onThemeChange,
}: SettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importStatus, setImportStatus] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const handleToggleCapture = async () => {
    await setExtensionSetting('captureEnabled', !settings.captureEnabled);
  };

  const handleScheduleChange = async (schedule: AutoBackupSchedule) => {
    await setExtensionSetting('autoBackupSchedule', schedule);
    try {
      await browser.runtime.sendMessage({
        type: 'UPDATE_AUTO_BACKUP_ALARM',
        payload: { schedule },
      });
    } catch {
      // Ignore if running outside extension runtime
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const envelope = parseImportedBackupJson(text);
      const res = await importBackupEnvelope(envelope);
      setImportStatus({
        kind: 'ok',
        text: t.importSuccess(res.importedConversations, res.importedMessages),
      });
    } catch {
      setImportStatus({ kind: 'err', text: t.importError });
    } finally {
      e.target.value = '';
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm(t.clearAllConfirm)) return;
    await clearAllBackups();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <h2 className="text-base font-bold">{t.settings}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label={t.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5 text-sm">
          {/* Privacy Assurance */}
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t.privacyNote}</span>
          </div>

          {/* Language */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              {t.language}
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onLocaleChange('en')}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  settings.locale === 'en'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800'
                }`}
              >
                English (LTR)
              </button>
              <button
                type="button"
                onClick={() => onLocaleChange('fa')}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  settings.locale === 'fa'
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800'
                }`}
              >
                فارسی (RTL)
              </button>
            </div>
          </div>

          {/* Theme */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              {t.theme}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['system', 'light', 'dark'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onThemeChange(mode)}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    settings.theme === mode
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800'
                  }`}
                >
                  {mode === 'system'
                    ? t.themeSystem
                    : mode === 'light'
                      ? t.themeLight
                      : t.themeDark}
                </button>
              ))}
            </div>
          </div>

          {/* Capture Toggle */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
            <div>
              <div className="text-xs font-semibold">{t.captureToggle}</div>
              <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                {t.captureToggleDesc}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.captureEnabled}
              onClick={handleToggleCapture}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                settings.captureEnabled ? 'bg-emerald-600' : 'bg-zinc-300 dark:bg-zinc-700'
              }`}
            >
              <span
                className={`block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow transition ${
                  settings.captureEnabled ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0.5 rtl:-translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {/* Scheduled Auto-ZIP */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              {t.autoBackupSchedule}
            </label>
            <select
              value={settings.autoBackupSchedule}
              onChange={(e) => handleScheduleChange(e.target.value as AutoBackupSchedule)}
              className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="off">{t.scheduleOff}</option>
              <option value="daily">{t.scheduleDaily}</option>
              <option value="weekly">{t.scheduleWeekly}</option>
            </select>
          </div>

          {/* Import JSON Backup */}
          <div className="rounded-xl border border-zinc-200 p-3.5 dark:border-zinc-800">
            <div className="text-xs font-semibold">{t.importBackup}</div>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              {t.importBackupDesc}
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-1.5 text-xs font-semibold transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{t.importBackup}</span>
            </button>
            {importStatus && (
              <p
                className={`mt-2 text-xs ${
                  importStatus.kind === 'ok'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {importStatus.text}
              </p>
            )}
          </div>

          {/* Danger Zone */}
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
            <div className="text-xs font-semibold text-rose-700 dark:text-rose-400">
              {t.dangerZone}
            </div>
            <button
              type="button"
              onClick={handleClearAll}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.clearAllData}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
