import {
  parseConversationListResponse,
  parseConversationStreamTurn,
  parseFullConversationResponse,
} from '@/lib/parser/chatgpt-parser';
import {
  WINDOW_BRIDGE_SOURCE,
  type RuntimeMessage,
  type WindowBridgeMessage,
} from '@/lib/messaging';

/**
 * Layer 2 — Isolated World Content Script (`runAt: 'document_start'`).
 *
 * Receives raw intercepted payloads from the Main World script via `window.postMessage`,
 * parses them with the isolated ChatGPT parser module, and forwards clean domain models
 * to the Background Service Worker for persistence in IndexedDB.
 */
export default defineContentScript({
  matches: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  runAt: 'document_start',
  main() {
    function sendToBackground(message: RuntimeMessage): void {
      try {
        void browser.runtime.sendMessage(message).catch(() => {
          // Extension context may be invalidated during reload
        });
      } catch {
        // Ignore when extension context is invalidated
      }
    }

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.origin !== window.location.origin) return;

      const data = event.data as WindowBridgeMessage | undefined;
      if (!data || data.source !== WINDOW_BRIDGE_SOURCE) return;

      try {
        switch (data.type) {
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
  },
});
