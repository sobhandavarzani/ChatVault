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
 * Persists captured conversations to IndexedDB (Dexie), coordinates scheduled
 * ZIP exports via browser.alarms, and notifies open extension views.
 */
export default defineBackground(() => {
  // Restore auto-backup alarm on startup / install
  browser.runtime.onInstalled.addListener(() => {
    void getExtensionSettings().then((settings) =>
      syncAutoBackupAlarm(settings.autoBackupSchedule)
    );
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

        default:
          return { ok: false };
      }
    };

    handle()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));

    return true; // Keep message channel open for async response
  });
});
