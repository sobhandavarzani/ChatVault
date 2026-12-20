import {
  parseConversationListResponse,
  parseConversationStreamTurn,
  parseFullConversationResponse,
} from '@/lib/parser/chatgpt-parser';
import {
  WINDOW_BRIDGE_SOURCE,
  WINDOW_COMMAND_SOURCE,
  type RuntimeMessage,
  type WindowBridgeMessage,
  type WindowCommandMessage,
} from '@/lib/messaging';

/**
 * Layer 2 — Isolated World Content Script (`runAt: 'document_start'`).
 *
 * Bridges intercepted ChatGPT payloads from the Main World script to the
 * Background Service Worker, and forwards explicit sync commands from Popup/Background
 * into the Main World script.
 */
export default defineContentScript({
  matches: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  runAt: 'document_start',
  main() {
    const GUARD_KEY = '__CHATVAULT_CONTENT_READY__';
    const win = window as unknown as Record<string, unknown>;
    if (win[GUARD_KEY]) return;
    win[GUARD_KEY] = true;

    const pendingCommands = new Map<
      string,
      {
        resolve: (value: unknown) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    >();

    function sendToBackground(message: RuntimeMessage): void {
      try {
        void browser.runtime.sendMessage(message).catch(() => {
          // Extension context may be invalidated during reload
        });
      } catch {
        // Ignore when extension context is invalidated
      }
    }

    function sendCommandToMainWorld(
      command:
        | { type: 'SYNC_CURRENT_CHAT' }
        | { type: 'SYNC_RECENT_CHATS'; limit?: number },
      timeoutMs = 30000
    ): Promise<unknown> {
      const requestId = `cv_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pendingCommands.delete(requestId);
          resolve({ ok: false, syncedCount: 0, error: 'SYNC_TIMEOUT' });
        }, timeoutMs);

        pendingCommands.set(requestId, { resolve, timer });

        const msg: WindowCommandMessage = {
          source: WINDOW_COMMAND_SOURCE,
          requestId,
          ...command,
        };
        window.postMessage(msg, window.location.origin);
      });
    }

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.origin !== window.location.origin) return;

      const data = event.data as WindowBridgeMessage | undefined;
      if (!data || data.source !== WINDOW_BRIDGE_SOURCE) return;

      try {
        switch (data.type) {
          case 'SYNC_COMMAND_RESULT': {
            const pending = pendingCommands.get(data.requestId);
            if (pending) {
              clearTimeout(pending.timer);
              pendingCommands.delete(data.requestId);
              pending.resolve(data.payload);
            }
            break;
          }

          case 'CONVERSATION_DETAIL_CAPTURED': {
            const parsed = parseFullConversationResponse(
              data.payload.rawJson,
              data.payload.conversationId
            );
            if (parsed) {
              sendToBackground({
                type: 'SAVE_FULL_CONVERSATION',
                payload: parsed,
              });
            }
            break;
          }

          case 'CONVERSATION_DOM_CAPTURED': {
            if (data.payload?.conversation?.id && data.payload.messages.length > 0) {
              sendToBackground({
                type: 'SAVE_FULL_CONVERSATION',
                payload: data.payload,
              });
            }
            break;
          }

          case 'CONVERSATION_STREAM_CAPTURED': {
            const turn = parseConversationStreamTurn(
              data.payload.requestBody,
              data.payload.sseText
            );
            if (turn) {
              sendToBackground({
                type: 'SAVE_STREAM_TURN',
                payload: turn,
              });
            }
            break;
          }

          case 'CONVERSATION_LIST_CAPTURED': {
            const updates = parseConversationListResponse(data.payload.rawJson);
            if (updates.length > 0) {
              sendToBackground({
                type: 'UPDATE_CONVERSATION_METADATA',
                payload: updates,
              });
            }
            break;
          }

          case 'CONVERSATION_PATCH_CAPTURED': {
            const body = data.payload.patchBody as Record<string, unknown> | null;
            if (!body || typeof body !== 'object') break;
            const title = typeof body.title === 'string' ? body.title : undefined;
            const isArchived =
              typeof body.is_archived === 'boolean' ? body.is_archived : undefined;
            if (title !== undefined || isArchived !== undefined) {
              sendToBackground({
                type: 'UPDATE_CONVERSATION_METADATA',
                payload: [
                  {
                    id: data.payload.conversationId,
                    title,
                    isArchived,
                    updatedAt: Date.now(),
                  },
                ],
              });
            }
            break;
          }
        }
      } catch {
        // Guard against unexpected OpenAI payload changes
      }
    });

    browser.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const msg = rawMessage as RuntimeMessage | undefined;
      if (!msg || typeof msg.type !== 'string') {
        sendResponse({ ok: false });
        return true;
      }

      if (msg.type === 'CONTENT_PING') {
        sendResponse({ ok: true, url: window.location.href });
        return true;
      }

      if (msg.type === 'CONTENT_RUN_SYNC') {
        const command =
          msg.payload.mode === 'recent'
            ? ({ type: 'SYNC_RECENT_CHATS', limit: msg.payload.limit } as const)
            : ({ type: 'SYNC_CURRENT_CHAT' } as const);

        sendCommandToMainWorld(command, msg.payload.mode === 'recent' ? 60000 : 15000)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, syncedCount: 0, error: String(err) }));
        return true;
      }

      sendResponse({ ok: false });
      return true;
    });
  },
});
