# ChatVault — Local-First ChatGPT Backup Extension

> **100% Local · Zero Telemetry · Open Source (MIT)**  
> Real-time passive backup for your ChatGPT conversations, complete with a tree-preserving local IndexedDB vault, offline ChatGPT-like reader, full-text search, bilingual UI (`English` + `فارسی` with auto RTL/LTR), and one-click **Context Handoff** for continuing work in a new account.

---

## Why ChatVault?

Developers, researchers, and writers keep months of working memory inside ChatGPT threads. If an account is suddenly locked, suspended, or loses access, that knowledge disappears instantly.

**ChatVault** silently backs up your conversations **as you use ChatGPT**:
- **Real-time Network Interception (Main World `fetch` wrapper):** Clones responses from `chatgpt.com`'s internal API (`GET /backend-api/conversation/:id` and `POST /backend-api/f/conversation` SSE streams — supporting both classic and modern `delta_encoding` v1 streams) without ever touching or slowing down the page.
- **Lossless Tree Storage (`Dexie.js` / `IndexedDB`):** Preserves edited prompts and regenerated answers as a full message tree (`parentId` / `childrenIds`) — switch between branches offline just like in ChatGPT.
- **Offline Dashboard & Instant Full-Text Search (`MiniSearch`):** Browse, tag, archive, copy code blocks, and search across thousands of messages even with no internet or after an account ban.
- **Context Handoff ("Continue in New Account"):** Generates a clean Markdown transcript wrapped with an English or Persian continuation prompt so you can upload/paste it into a brand-new ChatGPT account and pick up right where you left off.
- **Multi-Format Exports & Importer:** Export single chats or your entire vault to **Markdown (`.md`)**, **Lossless JSON (`.json`)**, **Printable HTML/PDF (`.html`)**, or a full **ZIP archive (`.zip`)**. Also imports both ChatVault JSON backups and OpenAI's official `conversations.json` export.
- **Bilingual UI & Smart BiDi:** Switch the interface between English (LTR) and Persian/Farsi (RTL), while every chat message and paragraph automatically detects its own RTL/LTR direction.

---

## Architecture (4 Layers — Manifest V3)

1. **Main World Script (`src/entrypoints/injected.content.ts`)**  
   Runs at `document_start` in `world: 'MAIN'` on `https://chatgpt.com/*` and `https://chat.openai.com/*`. Passively wraps `window.fetch`, calls `.clone()` on matched responses, collects completed SSE streams, and posts them to the same origin via `window.postMessage`.
2. **Isolated World Content Script (`src/entrypoints/content.ts`)**  
   Receives bridge messages, parses them using the isolated modular parser (`src/lib/parser/chatgpt-parser.ts` + `src/lib/parser/sse-decoder.ts`), and sends normalized domain objects to the background worker.
3. **Background Service Worker + IndexedDB (`src/entrypoints/background.ts`, `src/lib/db.ts`)**  
   Persists conversations, message trees, and settings into the extension's own `IndexedDB` (`ChatGPTLocalBackup`) via `Dexie.js`, and manages optional scheduled ZIP downloads via `browser.alarms`.
4. **UI Layer (`src/entrypoints/popup/`, `src/entrypoints/dashboard/`)**  
   React 19 + Tailwind CSS v4 + Lucide icons + Highlight.js + MiniSearch, reading directly from the extension's local `IndexedDB`.

---

## Privacy & Permissions Transparency

ChatVault makes **zero external network requests** and includes **zero analytics or telemetry**. All data remains strictly on your machine inside your browser's extension `IndexedDB`.

| Permission | Why it is needed |
| --- | --- |
| `storage` | Persists lightweight extension state. |
| `alarms` | Powers optional user-configured daily/weekly automatic ZIP backups. |
| `downloads` | Saves scheduled ZIP backups to your local Downloads folder. |
| `activeTab` | Detects the currently open `chatgpt.com/c/<id>` chat only when you click the extension popup, enabling one-click current-chat sync & export. |
| `scripting` + Host permission (`https://chatgpt.com/*`, `https://chat.openai.com/*`) | Automatically attaches to already-open ChatGPT tabs on install/update and powers the one-click Sync buttons. Scoped strictly to ChatGPT domains — no other website is ever touched. |

---

## Development & Building

### Prerequisites
- Node.js 20+
- npm

### Commands

```bash
# Install dependencies
npm install

# Run unit tests
npm test

# Type-check
npm run typecheck

# Start dev mode (Chrome)
npm run dev

# Start dev mode (Firefox)
npm run dev:firefox

# Build production extension (Chrome -> .output/chrome-mv3)
npm run build

# Build production extension (Firefox -> .output/firefox-mv3)
npm run build:firefox

# Create release ZIP packages
npm run zip
```

### Load Unpacked in Chrome / Edge / Brave
1. Run `npm run build`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select `.output/chrome-mv3`.
4. Open [chatgpt.com](https://chatgpt.com), click any existing chat or send a message, then click the **ChatVault** icon!

---

## Updating When OpenAI Changes Its API

All ChatGPT API endpoint matching, JSON mapping parsing, and SSE stream decoding live inside two isolated files:
- `src/lib/parser/sse-decoder.ts`
- `src/lib/parser/chatgpt-parser.ts`

Contributors can update parsing behavior and verify against `tests/parser.test.ts` without touching storage or UI code.

## License

MIT © ChatVault Contributors
