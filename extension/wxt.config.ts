import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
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
  },
  // Development runs inside a container, so don't try to launch a browser. Load
  // extension/.output/chrome-mv3 as an unpacked extension instead.
  webExt: { disabled: true },
});
