import { classifyChatGptEndpoint } from '@/lib/parser/chatgpt-parser';
import { WINDOW_BRIDGE_SOURCE, type WindowBridgeMessage } from '@/lib/messaging';

/**
 * Layer 1 — Main World Script (`world: 'MAIN'`, `runAt: 'document_start'`).
 *
 * Wraps `window.fetch` passively to observe ChatGPT's own internal API responses
 * without ever modifying, blocking, or re-requesting them.
 * All response bodies are cloned via `.clone()` before reading so ChatGPT's UI
 * receives the original stream untouched.
 */
export default defineContentScript({
  matches: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const GUARD_KEY = '__CHATVAULT_FETCH_WRAPPED__';
    const win = window as unknown as Record<string, unknown>;
    if (win[GUARD_KEY]) return;
    win[GUARD_KEY] = true;

    const originalFetch = window.fetch.bind(window);

    function postBridge(message: WindowBridgeMessage): void {
      try {
        window.postMessage(message, window.location.origin);
      } catch {
        // Ignore cross-origin or serialization errors silently
      }
    }

    function resolveRequestInfo(
      input: RequestInfo | URL,
      init?: RequestInit
    ): { url: string; method: string; bodyText: string | null } {
      let url = '';
      let method = init?.method ?? 'GET';
      let bodyText: string | null = null;

      if (typeof input === 'string') {
        url = input;
      } else if (input instanceof URL) {
        url = input.toString();
      } else if (input instanceof Request) {
        url = input.url;
        if (!init?.method) method = input.method;
      }

      if (typeof init?.body === 'string') {
        bodyText = init.body;
      }

      return { url, method, bodyText };
    }

    async function readRequestBodyFallback(
      input: RequestInfo | URL,
      existingBody: string | null
    ): Promise<string | null> {
      if (existingBody !== null) return existingBody;
      if (input instanceof Request) {
        try {
          return await input.clone().text();
        } catch {
          return null;
        }
      }
      return null;
    }

    async function consumeSseClone(
      clonedResponse: Response,
      requestBody: string | null
    ): Promise<void> {
      try {
        const reader = clonedResponse.body?.getReader();
        if (!reader) {
          const text = await clonedResponse.text();
          if (text) {
            postBridge({
              source: WINDOW_BRIDGE_SOURCE,
              type: 'CONVERSATION_STREAM_CAPTURED',
              payload: { requestBody, sseText: text },
            });
          }
          return;
        }

        const decoder = new TextDecoder('utf-8');
        const chunks: string[] = [];

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(decoder.decode(value, { stream: true }));
          }
        }
        chunks.push(decoder.decode());

        const fullSseText = chunks.join('');
        if (fullSseText.trim()) {
          postBridge({
            source: WINDOW_BRIDGE_SOURCE,
            type: 'CONVERSATION_STREAM_CAPTURED',
            payload: { requestBody, sseText: fullSseText },
          });
        }
      } catch {
        // Stream may have been aborted by user ("Stop generating"); ignore safely
      }
    }

    window.fetch = async function patchedFetch(
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      const { url, method, bodyText } = resolveRequestInfo(input, init);
      const endpoint = classifyChatGptEndpoint(url, method);

      // Capture Request body before passing `input` to originalFetch if it's a Request object
      let capturedReqBodyPromise: Promise<string | null> | null = null;
      if (
        endpoint &&
        (endpoint.kind === 'conversation_stream' || endpoint.kind === 'conversation_patch')
      ) {
        capturedReqBodyPromise = readRequestBodyFallback(input, bodyText);
      }

      const response = await originalFetch(input, init);

      if (!endpoint || !response.ok) {
        return response;
      }

      try {
        if (endpoint.kind === 'conversation_detail') {
          const cloned = response.clone();
          cloned
            .json()
            .then((rawJson) => {
              postBridge({
                source: WINDOW_BRIDGE_SOURCE,
                type: 'CONVERSATION_DETAIL_CAPTURED',
                payload: { conversationId: endpoint.conversationId, rawJson },
              });
            })
            .catch(() => {});
        } else if (endpoint.kind === 'conversation_list') {
          const cloned = response.clone();
          cloned
            .json()
            .then((rawJson) => {
              postBridge({
                source: WINDOW_BRIDGE_SOURCE,
                type: 'CONVERSATION_LIST_CAPTURED',
                payload: { rawJson },
              });
            })
            .catch(() => {});
        } else if (endpoint.kind === 'conversation_patch') {
          const reqBody = await (capturedReqBodyPromise ?? Promise.resolve(bodyText));
          if (reqBody) {
            try {
              const patchBody = JSON.parse(reqBody);
              postBridge({
                source: WINDOW_BRIDGE_SOURCE,
                type: 'CONVERSATION_PATCH_CAPTURED',
                payload: { conversationId: endpoint.conversationId, patchBody },
              });
            } catch {
              // Non-JSON patch body
            }
          }
        } else if (endpoint.kind === 'conversation_stream') {
          const contentType = response.headers.get('content-type') ?? '';
          if (
            contentType.includes('text/event-stream') ||
            contentType.includes('application/json') ||
            contentType === ''
          ) {
            const cloned = response.clone();
            const reqBody = await (capturedReqBodyPromise ?? Promise.resolve(bodyText));
            // Do not await: consume cloned stream asynchronously so ChatGPT UI streams immediately
            void consumeSseClone(cloned, reqBody);
          }
        }
      } catch {
        // Never disrupt ChatGPT's fetch lifecycle
      }

      return response;
    };
  },
});
