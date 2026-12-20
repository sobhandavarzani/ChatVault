import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getExtensionSettings, setExtensionSetting } from '../db';
import { DEFAULT_SETTINGS, type AppLocale, type AppTheme, type ExtensionSettings } from '../types';
import { en, type TranslationDictionary } from './en';
import { fa } from './fa';

export const dictionaries: Record<AppLocale, TranslationDictionary> = { en, fa };

export function getDictionary(locale: AppLocale): TranslationDictionary {
  return dictionaries[locale] ?? en;
}

export function formatRelativeTime(
  timestamp: number | null | undefined,
  t: TranslationDictionary
): string {
  if (!timestamp) return t.never;
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return t.justNow;
  if (diffSec < 60) return t.secondsAgo(diffSec);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t.minutesAgo(diffMin);
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t.hoursAgo(diffHr);
  const diffDay = Math.floor(diffHr / 24);
  return t.daysAgo(diffDay);
}

/**
 * Reactive hook backed by Dexie settings that keeps UI locale (`en`/`fa`),
 * document `dir` (`ltr`/`rtl`), and light/dark theme synchronized across Popup & Dashboard.
 */
export function useAppSettings() {
  const liveSettings = useLiveQuery(() => getExtensionSettings(db), []);
  const settings: ExtensionSettings = liveSettings ?? DEFAULT_SETTINGS;
  const [resolvedDark, setResolvedDark] = useState(false);

  const locale = settings.locale;
  const dir: 'rtl' | 'ltr' = locale === 'fa' ? 'rtl' : 'ltr';
  const t = getDictionary(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const compute = () => {
      const isDark =
        settings.theme === 'dark' || (settings.theme === 'system' && media.matches);
      setResolvedDark(isDark);
      document.documentElement.classList.toggle('dark', isDark);
    };
    compute();
    media.addEventListener('change', compute);
    return () => media.removeEventListener('change', compute);
  }, [settings.theme]);

  const setLocale = (next: AppLocale) => setExtensionSetting('locale', next);
  const setTheme = (next: AppTheme) => setExtensionSetting('theme', next);

  return {
    settings,
    locale,
    dir,
    t,
    isDark: resolvedDark,
    setLocale,
    setTheme,
  };
}
