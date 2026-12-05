import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: ({ browser }) => ({
    name: 'Snaffle',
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
  // extension/.output/chrome-mv3 as an unpacked extension instead.
  webExt: { disabled: true },
  zip: {
    artifactTemplate: 'snaffle-{{version}}-{{browser}}.zip',
    sourcesTemplate: 'snaffle-{{version}}-sources.zip',
  },
});
