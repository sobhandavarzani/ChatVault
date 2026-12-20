import { classifyChatGptEndpoint } from '@/lib/parser/chatgpt-parser';
import {
  WINDOW_BRIDGE_SOURCE,
  WINDOW_COMMAND_SOURCE,
  type WindowBridgeMessage,
  type WindowCommandMessage,
} from '@/lib/messaging';
import type { MessageNode, ParsedConversationPayload } from '@/lib/types';

/**
 * Layer 1 — Main World Script (`world: 'MAIN'`, `runAt: 'document_start'`).
 *
 * 1. Passively wraps `window.fetch` to clone and forward ChatGPT API responses
 *    (full conversation loads, live SSE streams, sidebar list, title generation, PATCHes).
 * 2. Automatically syncs the currently open `/c/<id>` conversation if ChatGPT loaded it
 *    via SSR / cache without triggering a client-side `GET /backend-api/conversation/<id>`,
 *    using the browser's own same-origin session (with a clean DOM fallback).
 * 3. Responds to explicit sync commands from the extension popup ("Sync This Chat" / "Sync Recent").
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
    let cachedBearerToken: string | null = null;
    const lastCapturedAt = new Map<string, number>();

    function postBridge(message: WindowBridgeMessage): void {
      try {
        window.postMessage(message, window.location.origin);
      } catch {
        // Ignore cross-origin or serialization errors silently
      }
    }

    function getConversationIdFromUrl(href = window.location.href): string | null {
      const match = href.match(/\/(?:g\/[^/]+\/)?c\/([0-9a-zA-Z_-]{8,})/);
      return match ? match[1] : null;
    }

    function extractAuthHeader(input: RequestInfo | URL, init?: RequestInit): string | null {
      const scanHeaders = (headers: HeadersInit | undefined): string | null => {
        if (!headers) return null;
        if (headers instanceof Headers) {
          return headers.get('authorization') ?? headers.get('Authorization');
        }
        if (Array.isArray(headers)) {
          for (const [k, v] of headers) {
            if (k.toLowerCase() === 'authorization') return v;
          }
          return null;
        }
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === 'authorization' && typeof v === 'string') return v;
        }
        return null;
      };

      const fromInit = scanHeaders(init?.headers);
      if (fromInit) return fromInit;
      if (input instanceof Request) {
        return input.headers.get('authorization');
      }
      return null;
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
      } else if (init?.body instanceof Uint8Array || init?.body instanceof ArrayBuffer) {
        try {
          bodyText = new TextDecoder('utf-8').decode(init.body);
        } catch {
          bodyText = null;
        }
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

    async function getAccessToken(): Promise<string | null> {
      if (cachedBearerToken) return cachedBearerToken;
      try {
        const res = await originalFetch('/api/auth/session', {
          method: 'GET',
          credentials: 'include',
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { accessToken?: string };
        if (typeof json?.accessToken === 'string' && json.accessToken) {
          cachedBearerToken = `Bearer ${json.accessToken}`;
          return cachedBearerToken;
        }
      } catch {
        // Session endpoint unavailable (e.g. logged out)
      }
      return null;
    }

    async function fetchConversationViaApi(conversationId: string): Promise<boolean> {
      try {
        const token = await getAccessToken();
        const headers: Record<string, string> = { accept: 'application/json' };
        if (token) headers.authorization = token;

        const res = await originalFetch(`/backend-api/conversation/${encodeURIComponent(conversationId)}`, {
          method: 'GET',
          credentials: 'include',
          headers,
        });
        if (!res.ok) return false;
        const rawJson = await res.json();
        if (!rawJson || typeof rawJson !== 'object' || !('mapping' in rawJson)) {
          return false;
        }

        lastCapturedAt.set(conversationId, Date.now());
        postBridge({
          source: WINDOW_BRIDGE_SOURCE,
          type: 'CONVERSATION_DETAIL_CAPTURED',
          payload: { conversationId, rawJson },
        });
        return true;
      } catch {
        return false;
      }
    }

    /**
     * Clean zero-failure DOM fallback when a conversation is already rendered on screen
     * (e.g. anonymous/logged-out chat or SSR-hydrated page where API fetch is unavailable).
     */
    function captureConversationFromDom(conversationId: string): boolean {
      const roleNodes = Array.from(
        document.querySelectorAll<HTMLElement>('[data-message-author-role]')
      );
      if (roleNodes.length === 0) return false;

      const now = Date.now();
      const rawTitle = (document.title || '')
        .replace(/\s*[-|–]\s*ChatGPT\s*$/i, '')
        .trim();

      const messages: MessageNode[] = [];
      let prevId: string | null = null;

      for (let i = 0; i < roleNodes.length; i++) {
        const el = roleNodes[i];
        const rawRole = el.getAttribute('data-message-author-role');
        if (rawRole !== 'user' && rawRole !== 'assistant' && rawRole !== 'tool') continue;

        const msgId = el.getAttribute('data-message-id') || `${conversationId}-dom-${i}`;
        const textContainer =
          el.querySelector<HTMLElement>('.markdown, .whitespace-pre-wrap') ?? el;
        const content = (textContainer.innerText || textContainer.textContent || '').trim();
        if (!content) continue;

        const node: MessageNode = {
          id: msgId,
          conversationId,
          parentId: prevId,
          childrenIds: [],
          role: rawRole,
          content,
          contentType: 'text',
          createdAt: now - (roleNodes.length - i) * 1000,
        };

        if (prevId && messages.length > 0) {
          messages[messages.length - 1].childrenIds.push(msgId);
        }
        messages.push(node);
        prevId = msgId;
      }

      if (messages.length === 0) return false;

      const payload: ParsedConversationPayload = {
        conversation: {
          id: conversationId,
          title:
            rawTitle && rawTitle.toLowerCase() !== 'chatgpt'
              ? rawTitle
              : messages[0].content.slice(0, 72) || 'Untitled Chat',
          createdAt: messages[0].createdAt,
          updatedAt: now,
          currentNodeId: messages[messages.length - 1].id,
          isArchived: false,
          messageCount: messages.length,
        },
        messages,
      };

      lastCapturedAt.set(conversationId, now);
      postBridge({
        source: WINDOW_BRIDGE_SOURCE,
        type: 'CONVERSATION_DOM_CAPTURED',
        payload,
      });
      return true;
    }

    async function syncCurrentChat(force = false): Promise<{
      ok: boolean;
      conversationId?: string;
      source?: 'api' | 'dom';
      error?: string;
    }> {
      const conversationId = getConversationIdFromUrl();
      if (!conversationId) {
        return { ok: false, error: 'NO_ACTIVE_CHAT_URL' };
      }

      if (!force) {
        const prev = lastCapturedAt.get(conversationId) ?? 0;
        if (Date.now() - prev < 4000) {
          return { ok: true, conversationId, source: 'api' };
        }
      }

      const apiOk = await fetchConversationViaApi(conversationId);
      if (apiOk) {
        return { ok: true, conversationId, source: 'api' };
      }

      const domOk = captureConversationFromDom(conversationId);
      if (domOk) {
        return { ok: true, conversationId, source: 'dom' };
      }

      return { ok: false, conversationId, error: 'CAPTURE_FAILED' };
    }

    async function syncRecentChats(limit = 20): Promise<{
      ok: boolean;
      syncedCount: number;
      error?: string;
    }> {
      try {
        const token = await getAccessToken();
        const headers: Record<string, string> = { accept: 'application/json' };
        if (token) headers.authorization = token;

        const listRes = await originalFetch(
          `/backend-api/conversations?offset=0&limit=${Math.min(Math.max(limit, 1), 50)}&order=updated`,
          {
            method: 'GET',
            credentials: 'include',
            headers,
          }
        );
        if (!listRes.ok) {
          // Fallback: at least sync current chat if open
          const curr = await syncCurrentChat(true);
          return { ok: curr.ok, syncedCount: curr.ok ? 1 : 0, error: curr.error };
        }

        const listJson = (await listRes.json()) as { items?: Array<{ id?: string }> };
        const items = Array.isArray(listJson?.items) ? listJson.items : [];
        let syncedCount = 0;

        for (const item of items) {
          if (!item?.id) continue;
          const ok = await fetchConversationViaApi(item.id);
          if (ok) syncedCount++;
          // Gentle pacing so we never hammer ChatGPT's backend
          await new Promise((r) => setTimeout(r, 300));
        }

        return { ok: syncedCount > 0 || items.length === 0, syncedCount };
      } catch (err) {
        return { ok: false, syncedCount: 0, error: String(err) };
      }
    }

    async function consumeSseClone(
      clonedResponse: Response,
      requestBody: string | null
    ): Promise<void> {
      try {
        const reader = clonedResponse.body?.getReader();
        let fullSseText = '';

        if (!reader) {
          fullSseText = await clonedResponse.text();
        } else {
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
          fullSseText = chunks.join('');
        }

        if (fullSseText.trim()) {
          postBridge({
            source: WINDOW_BRIDGE_SOURCE,
            type: 'CONVERSATION_STREAM_CAPTURED',
            payload: { requestBody, sseText: fullSseText },
          });
        }

        // After the stream completes, perform a lossless full-tree sync shortly after
        // so branching/citations/generated titles are guaranteed 100% accurate.
        setTimeout(() => {
          const cid = getConversationIdFromUrl();
          if (cid) {
            void fetchConversationViaApi(cid);
          }
        }, 1200);
      } catch {
        // Stream may have been aborted by user ("Stop generating"); ignore safely
      }
    }

    // Wrap window.fetch
    window.fetch = async function patchedFetch(
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> {
      const { url, method, bodyText } = resolveRequestInfo(input, init);
      const endpoint = classifyChatGptEndpoint(url, method);

      // Passively remember Authorization Bearer token from ChatGPT's own backend requests
      if (url.includes('/backend-api/')) {
        const auth = extractAuthHeader(input, init);
        if (auth && auth.toLowerCase().startsWith('bearer ')) {
          cachedBearerToken = auth;
        }
      }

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
              lastCapturedAt.set(endpoint.conversationId, Date.now());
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
        } else if (endpoint.kind === 'conversation_gen_title') {
          const cloned = response.clone();
          cloned
            .json()
            .then((rawJson: { title?: string }) => {
              if (typeof rawJson?.title === 'string' && rawJson.title.trim()) {
                postBridge({
                  source: WINDOW_BRIDGE_SOURCE,
                  type: 'CONVERSATION_PATCH_CAPTURED',
                  payload: {
                    conversationId: endpoint.conversationId,
                    patchBody: { title: rawJson.title.trim() },
                  },
                });
              }
            })
            .catch(() => {});
        } else if (endpoint.kind === 'conversation_stream') {
          const contentType = response.headers.get('content-type') ?? '';
          if (
            contentType.includes('text/event-stream') ||
            contentType.includes('application/json') ||
            contentType === ''
          ) {
            const cloned = response.clone();
            const reqBody = await (capturedReqBodyPromise ?? Promise.resolve(bodyText));
            void consumeSseClone(cloned, reqBody);
          }
        }
      } catch {
        // Never disrupt ChatGPT's fetch lifecycle
      }

      return response;
    };

    // Auto-sync the active `/c/<id>` conversation on initial load and SPA navigation
    // (handles SSR-loaded pages and tabs that were already open when ChatVault was installed).
    let lastCheckedHref = '';
    const scheduleAutoSyncForCurrentUrl = () => {
      const href = window.location.href;
      if (href === lastCheckedHref) return;
      lastCheckedHref = href;
      const cid = getConversationIdFromUrl(href);
      if (!cid) return;

      setTimeout(() => {
        if (getConversationIdFromUrl() !== cid) return;
        const prev = lastCapturedAt.get(cid) ?? 0;
        if (Date.now() - prev < 5000) return;
        void syncCurrentChat(false);
      }, 1500);
    };

    const origPushState = history.pushState.bind(history);
    history.pushState = function patchedPushState(...args) {
      const ret = origPushState(...args);
      scheduleAutoSyncForCurrentUrl();
      return ret;
    };
    const origReplaceState = history.replaceState.bind(history);
    history.replaceState = function patchedReplaceState(...args) {
      const ret = origReplaceState(...args);
      scheduleAutoSyncForCurrentUrl();
      return ret;
    };
    window.addEventListener('popstate', scheduleAutoSyncForCurrentUrl);
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', scheduleAutoSyncForCurrentUrl, { once: true });
    } else {
      scheduleAutoSyncForCurrentUrl();
    }

    // Listen for explicit sync commands from the isolated content script (triggered via Popup)
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const cmd = event.data as WindowCommandMessage | undefined;
      if (!cmd || cmd.source !== WINDOW_COMMAND_SOURCE) return;

      if (cmd.type === 'SYNC_CURRENT_CHAT') {
        void syncCurrentChat(true).then((res) => {
          postBridge({
            source: WINDOW_BRIDGE_SOURCE,
            type: 'SYNC_COMMAND_RESULT',
            requestId: cmd.requestId,
            payload: {
              ok: res.ok,
              syncedCount: res.ok ? 1 : 0,
              conversationId: res.conversationId,
              source: res.source,
              error: res.error,
            },
          });
        });
      } else if (cmd.type === 'SYNC_RECENT_CHATS') {
        void syncRecentChats(cmd.limit ?? 20).then((res) => {
          postBridge({
            source: WINDOW_BRIDGE_SOURCE,
            type: 'SYNC_COMMAND_RESULT',
            requestId: cmd.requestId,
            payload: res,
          });
        });
      }
    });
  },
});
