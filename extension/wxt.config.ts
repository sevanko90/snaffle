import { defineConfig } from 'wxt';

// Dev server for `npm run dev` (hot reload). It runs inside the dev container, so it binds to
// all interfaces there, and the browser on your machine reaches it through the port that
// docker-compose.yml publishes.
const devPort = Number(process.env.WXT_DEV_PORT ?? 8788);
// File events don't always cross into the container (common on Windows/WSL2 with the code on
// the Windows drive). CHOKIDAR_USEPOLLING=true in .env switches every watcher to polling.
const polling = /^(1|true)$/i.test(process.env.CHOKIDAR_USEPOLLING ?? '');

export default defineConfig({
  manifest: ({ browser, command }) => ({
    // A different name in dev builds, so the dev and built extensions can't be mixed up.
    name: command === 'serve' ? 'Snaffle (dev)' : 'Snaffle',
    description: 'Clip full web pages, with a note, to your own Snaffle server.',
    // activeTab + scripting: capture the current page only when you click Clip.
    // <all_urls> host access: fetch a page's stylesheets, images and fonts from other
    // domains (pages' CORS rules would block the page itself), and reach your server.
    permissions: ['activeTab', 'scripting', 'storage'],
    host_permissions: ['<all_urls>'],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Clip this page',
      },
    },
    // Firefox needs a stable add-on ID for signing and store updates. Random, not personal.
    ...(browser === 'firefox' ? { browser_specific_settings: { gecko: { id: '{21ebb8da-872f-4e29-a8b4-706e944f66d9}', strict_min_version: '128.0' } } } : {}),
  }),
  // Development runs inside a container, so don't try to launch a browser. Load
  // extension/.output/chrome-mv3-dev (dev server) or chrome-mv3 (build) as an unpacked
  // extension instead.
  webExt: { disabled: true },
  dev: {
    server: { host: '0.0.0.0', port: devPort, origin: `http://localhost:${devPort}`, strictPort: true },
  },
  // The dev build's pages load their scripts from the dev server as modules, which browsers
  // fetch with CORS. Vite only allows localhost origins by default, so without this the
  // extension's pages (popup, options) come up blank. Allow extension origins, nothing else.
  vite: () => ({
    server: { cors: { origin: /^(chrome|moz|safari-web)-extension:\/\// } },
  }),
  watchOptions: polling ? { usePolling: true, interval: Number(process.env.CHOKIDAR_INTERVAL ?? 100) } : undefined,
  zip: {
    artifactTemplate: 'snaffle-{{version}}-{{browser}}.zip',
    sourcesTemplate: 'snaffle-{{version}}-sources.zip',
  },
});
