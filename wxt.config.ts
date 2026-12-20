import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  srcDir: 'src',
  publicDir: 'public',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    // @tailwindcss/vite targets Vite 6 types while WXT 0.19 bundles Vite 5 types; runtime is compatible
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugins: [tailwindcss() as any],
  }),
  manifest: ({ browser }) => ({
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'chatvault@sobhandavarzani.github.io',
          strict_min_version: '140.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
    name: 'ChatVault — Local ChatGPT Backup',
    short_name: 'ChatVault',
    description:
      'Local-first, zero-telemetry real-time backup for ChatGPT conversations with offline viewer, full-text search, and context handoff.',
    permissions: ['storage', 'alarms', 'downloads', 'activeTab', 'scripting'],
    host_permissions: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      96: 'icon/96.png',
      128: 'icon/128.png',
    },
  }),
});
