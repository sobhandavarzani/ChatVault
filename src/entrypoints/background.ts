import {
  getAllConversationBundles,
  getDatabaseStats,
  getExtensionSettings,
  setExtensionSetting,
  updateExistingConversationsMetadata,
  upsertFullConversation,
  upsertStreamTurn,
} from '@/lib/db';
import { buildZipBase64DataUrl } from '@/lib/exporters/zip-exporter';
import type { RuntimeMessage } from '@/lib/messaging';

const AUTO_BACKUP_ALARM_NAME = 'chatvault-auto-backup';

async function syncAutoBackupAlarm(schedule: 'off' | 'daily' | 'weekly'): Promise<void> {
  await browser.alarms.clear(AUTO_BACKUP_ALARM_NAME);
  if (schedule === 'off') return;

  const periodInMinutes = schedule === 'daily' ? 60 * 24 : 60 * 24 * 7;
  await browser.alarms.create(AUTO_BACKUP_ALARM_NAME, {
    delayInMinutes: periodInMinutes,
    periodInMinutes,
  });
}

async function injectScriptsIntoTab(tabId: number): Promise<void> {
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      files: ['content-scripts/injected.js'],
      world: 'MAIN',
    });
  } catch {
    // Tab may be restricted or already closed
  }
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      files: ['content-scripts/content.js'],
      world: 'ISOLATED',
    });
  } catch {
    // Tab may be restricted or already closed
  }
}

async function injectIntoExistingChatGptTabs(): Promise<void> {
  try {
    const tabs = await browser.tabs.query({
      url: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    });
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        await injectScriptsIntoTab(tab.id);
      }
    }
  } catch {
    // Ignore permission or browser differences
  }
}

async function ensureAndSyncTab(
  tabId: number,
  mode: 'current' | 'recent',
  limit?: number
): Promise<unknown> {
  // Check if isolated content script is already responsive; if not (tab was open pre-install), inject both scripts
  let alive = false;
  try {
    const ping = (await browser.tabs.sendMessage(tabId, { type: 'CONTENT_PING' })) as
      | { ok?: boolean }
      | undefined;
    alive = Boolean(ping?.ok);
  } catch {
    alive = false;
  }

  if (!alive) {
    await injectScriptsIntoTab(tabId);
    await new Promise((r) => setTimeout(r, 250));
  }

  return browser.tabs.sendMessage(tabId, {
    type: 'CONTENT_RUN_SYNC',
    payload: { mode, limit },
  });
}

async function runScheduledZipExport(): Promise<{ ok: boolean; count: number }> {
  const bundles = await getAllConversationBundles();
  if (bundles.length === 0) {
    return { ok: false, count: 0 };
  }

  const { dataUrl, filename } = await buildZipBase64DataUrl(bundles);
  await browser.downloads.download({
    url: dataUrl,
    filename: `ChatVault/${filename}`,
    saveAs: false,
  });
  await setExtensionSetting('lastExportAt', Date.now());
  return { ok: true, count: bundles.length };
}

function broadcastDbUpdated(conversationId?: string): void {
  const message: RuntimeMessage = {
    type: 'DB_UPDATED',
    payload: { conversationId, syncedAt: Date.now() },
  };
  void browser.runtime.sendMessage(message).catch(() => {
    // No popup/dashboard listener open right now — completely normal
  });
}

/**
 * Layer 3 — Background Service Worker.
 *
 * Persists captured conversations to IndexedDB (Dexie), injects into already-open
 * ChatGPT tabs on install/update, coordinates on-demand & scheduled backups.
 */
export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void getExtensionSettings().then((settings) =>
      syncAutoBackupAlarm(settings.autoBackupSchedule)
    );
    void injectIntoExistingChatGptTabs();
  });

  browser.runtime.onStartup.addListener(() => {
    void getExtensionSettings().then((settings) =>
      syncAutoBackupAlarm(settings.autoBackupSchedule)
    );
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_BACKUP_ALARM_NAME) {
      void runScheduledZipExport().catch(() => {});
    }
  });

  browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const message = rawMessage as RuntimeMessage | undefined;
    if (!message || typeof message.type !== 'string') {
      sendResponse({ ok: false });
      return true;
    }

    const handle = async () => {
      const settings = await getExtensionSettings();

      switch (message.type) {
        case 'SAVE_FULL_CONVERSATION': {
          if (!settings.captureEnabled) return { ok: true, skipped: true };
          const saved = await upsertFullConversation(message.payload);
          broadcastDbUpdated(saved.id);
          return { ok: true, conversationId: saved.id };
        }

        case 'SAVE_STREAM_TURN': {
          if (!settings.captureEnabled) return { ok: true, skipped: true };
          const saved = await upsertStreamTurn(message.payload);
          broadcastDbUpdated(saved.id);
          return { ok: true, conversationId: saved.id };
        }

        case 'UPDATE_CONVERSATION_METADATA': {
          if (!settings.captureEnabled) return { ok: true, skipped: true };
          const updated = await updateExistingConversationsMetadata(message.payload);
          if (updated > 0) broadcastDbUpdated();
          return { ok: true, updated };
        }

        case 'GET_STATS': {
          const stats = await getDatabaseStats();
          return { ok: true, stats };
        }

        case 'UPDATE_AUTO_BACKUP_ALARM': {
          await setExtensionSetting('autoBackupSchedule', message.payload.schedule);
          await syncAutoBackupAlarm(message.payload.schedule);
          return { ok: true };
        }

        case 'TRIGGER_ZIP_BACKUP': {
          return await runScheduledZipExport();
        }

        case 'SYNC_TAB_CHAT': {
          return await ensureAndSyncTab(
            message.payload.tabId,
            message.payload.mode,
            message.payload.limit
          );
        }

        default:
          return { ok: false };
      }
    };

    handle()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));

    return true;
  });
});
