import { readFileSync } from 'node:fs';
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { EXTENSION_DIR, PASSWORD, SERVER_URL, SITE, STATE_FILE, USERNAME } from './env.ts';

export { expect };

/** What a clip saved, as the website serves it back. */
export type Saved = {
  itemId: number;
  /** The saved copy, as stored (archived files point at /u/<uid>/items/<id>/asset/<ref>). */
  html: string;
  /** The saved copy opened in a tab (sandboxed, scripts off, as the website shows it). */
  page: Page;
  /** How many elements in the saved copy match (shadow roots included, as Playwright does). */
  count(selector: string): Promise<number>;
  /** The parts the clip couldn't archive, as listed on the clip's page. */
  missing(): Promise<{ url: string; reason: string }[]>;
};

/** An address in a saved copy that points at an archived file (rather than the original site). */
export const ARCHIVED = /\/items\/\d+\/asset\/[0-9a-f]+|(^|["'(\s])asset\/[0-9a-f]+/;

type ClipOptions = {
  /** Before clipping: scroll, click, wait for something. */
  before?: (page: Page) => Promise<unknown>;
  /** Viewport while the page is open (the capture works out what's on screen). */
  viewport?: { width: number; height: number };
  /** Folder to clip into (an id from POST /api/folders); default none. */
  folderId?: string;
};

type Worker_ = {
  /** Chromium with the built extension, signed in to the test server. */
  extContext: BrowserContext;
  extensionWorker: Worker;
  extensionId: string;
};

type Fixtures = {
  /** Opens a fixture page (path under e2e/fixtures), clips it with the extension, returns the saved copy. */
  clip: (path: string, options?: ClipOptions) => Promise<Saved>;
};

export const test = base.extend<Fixtures, Worker_>({
  // One Chromium with the built extension for the whole run, signed in to the test server
  // (extension: API token; website: a normal session, to read saved copies back).
  extContext: [
    async ({}, use) => {
      const context = await chromium.launchPersistentContext('', {
        channel: 'chromium',
        headless: true,
        viewport: { width: 1280, height: 800 },
        args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
      });
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  extensionWorker: [
    async ({ extContext: context }, use) => {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      const { token } = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string };
      await worker.evaluate(
        ([serverUrl, token, username]) => chrome.storage.local.set({ serverUrl, token, username }),
        [SERVER_URL, token, USERNAME] as const,
      );
      const login = await context.newPage();
      await login.goto(`${SERVER_URL}/login`);
      await login.getByLabel('Username').fill(USERNAME);
      await login.getByLabel('Password').fill(PASSWORD);
      await Promise.all([login.waitForURL((u) => !u.pathname.startsWith('/login')), login.getByRole('button', { name: 'Sign in', exact: true }).click()]);
      await login.close();
      await use(worker);
    },
    { scope: 'worker' },
  ],
  extensionId: [async ({ extensionWorker }, use) => use(new URL(extensionWorker.url()).host), { scope: 'worker' }],

  clip: async ({ extContext: context, extensionWorker, extensionId }, use) => {
    const opened: Page[] = [];
    await use(async (path, options = {}) => {
      const page = await context.newPage();
      opened.push(page);
      if (options.viewport) await page.setViewportSize(options.viewport);
      const url = new URL(path, SITE).href;
      await page.goto(url, { waitUntil: 'load' });
      await options.before?.(page);
      await page.bringToFront();

      const tabId = await extensionWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);
      if (!tabId) throw new Error(`No tab for ${url}`);

      // Clip the way the popup does: a "clip" message to the background worker, sent from an
      // extension page (the popup, opened as a tab, without bringing it to the front).
      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await page.bringToFront();
      const title = await page.title();
      let result = (await popup.evaluate(
        ({ tabId, title, folderId }) => chrome.runtime.sendMessage({ type: 'clip', tabId, title, note: '', folderId, newFolder: '' }),
        { tabId, title, folderId: options.folderId ?? '' },
      )) as { ok: true | false | 'choose'; itemUrl?: string; error?: string; large?: { ref: string }[] };
      if (result.ok === 'choose') {
        // Large files: include them all, as if the user ticked every one.
        result = (await popup.evaluate(
          ({ tabId, include }) => chrome.runtime.sendMessage({ type: 'clip-decide', tabId, include }),
          { tabId, include: result.large!.map((f) => f.ref) },
        )) as typeof result;
      }
      await popup.close();
      if (result.ok !== true || !result.itemUrl) throw new Error(`Clip failed: ${result.error ?? JSON.stringify(result)}`);

      const itemId = Number(new URL(result.itemUrl).pathname.split('/').pop());
      const savedUrl = `${SERVER_URL}/u/1/items/${itemId}/page`;
      const response = await context.request.get(savedUrl);
      expect(response.ok(), `saved copy ${savedUrl}`).toBeTruthy();
      const html = await response.text();
      const saved = await context.newPage();
      opened.push(saved);
      await saved.setViewportSize(options.viewport ?? { width: 1280, height: 800 });
      await saved.goto(savedUrl, { waitUntil: 'load' });
      return {
        itemId,
        html,
        page: saved,
        count: (selector) => saved.locator(selector).count(),
        missing: async () => {
          const item = await context.newPage();
          opened.push(item);
          await item.goto(`${SERVER_URL}/items/${itemId}`);
          return item.locator('details.missing li').evaluateAll((lis) =>
            lis.map((li) => ({
              url: li.querySelector('.missing-url')?.textContent ?? '',
              reason: (li.querySelector('.muted')?.textContent ?? '').replace(/^\(|\)$/g, ''),
            })),
          );
        },
      };
    });
    for (const p of opened) await p.close().catch(() => {});
  },
});
