import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../support/snaffle.ts';
import { SERVER_URL, SITE, STATE_FILE } from '../support/env.ts';

/** Opens the popup as if `url` were the active tab. */
async function popupFor(context: BrowserContext, extensionId: string, url: string) {
  const popup = await context.newPage();
  await popup.addInitScript((url) => {
    const fake = async () => [{ id: 999999, url, title: 'A page', active: true }];
    for (const api of [(globalThis as any).chrome, (globalThis as any).browser]) if (api?.tabs) api.tabs.query = fake;
  }, url);
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  return popup;
}

// Snaffle's own pages: no clipping offered.

test("the popup doesn't offer to clip your own Snaffle server", async ({ extContext, extensionId }) => {
  const popup = await extContext.newPage();
  // The popup clips the active tab; make that a page of the test server.
  await popup.addInitScript((url) => {
    const fake = async () => [{ id: 999999, url, title: 'Everything · Snaffle', active: true }];
    for (const api of [(globalThis as any).chrome, (globalThis as any).browser]) if (api?.tabs) api.tabs.query = fake;
  }, `${SERVER_URL}/`);
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.locator('#status')).toContainText('This is your Snaffle server');
  await expect(popup.locator('#clip-form')).toBeHidden();
  await popup.close();
});

/** Creates a folder through the API; returns its id. */
async function newFolder(context: BrowserContext, name: string): Promise<string> {
  const { token } = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string };
  const res = await context.request.post(`${SERVER_URL}/api/folders`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: `${name} ${Math.random().toString(36).slice(2, 6)}` },
  });
  return String(((await res.json()) as { id: number }).id);
}

/** The ids of the folders the popup has chosen (its chips). */
const chosen = (popup: Page) => popup.locator('#fp-chips [data-folder]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.folder));

test('clipping a page again starts in the folders of its latest clip', async ({ clip, extContext, extensionId }) => {
  const taps = await newFolder(extContext, 'Taps');
  const garden = await newFolder(extContext, 'Garden');
  const run = Math.random().toString(36).slice(2, 8);

  // Clip page A into two folders, then page B into none (so "last folders used" is none).
  await clip(`/shop.html?a=${run}`, { folderIds: [taps, garden] });
  await clip(`/shop.html?b=${run}`);

  const again = await popupFor(extContext, extensionId, `${SITE}/shop.html?a=${run}`);
  await expect(again.locator('#already')).toBeVisible();
  // The first folder, then "+1".
  await expect(again.locator('#already .more-folders')).toHaveText('+1');
  await expect.poll(() => chosen(again)).toEqual(expect.arrayContaining([taps, garden]));
  await again.close();

  // A page never clipped keeps the last folders used.
  const fresh = await popupFor(extContext, extensionId, `${SITE}/shop.html?c=${run}`);
  await expect(fresh.locator('#clip-form')).toBeVisible();
  await expect(fresh.locator('#fp-chips')).toHaveText('No folder');
  await fresh.close();
});

test('choosing folders: a tick box keeps the list open, a name closes it, × takes one off', async ({ extContext, extensionId }) => {
  const a = await newFolder(extContext, 'Alpha');
  const b = await newFolder(extContext, 'Beta');
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?pick=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  const list = popup.locator('#fp-list');
  const buttonTop = await popup.locator('#choose-folders').evaluate((el) => el.getBoundingClientRect().top);

  await popup.click('#choose-folders');
  await expect(list).toBeVisible();
  // The list opens upwards: it ends above the button.
  expect(await list.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(buttonTop);
  await popup.click(`#fp-list [data-folder="${a}"] .fp-tick`);
  await expect(list).toBeVisible();
  await popup.click(`#fp-list [data-folder="${b}"] .fp-name`);
  await expect(list).toBeHidden();
  await expect.poll(() => chosen(popup)).toEqual(expect.arrayContaining([a, b]));
  // Adding chips never moves the button.
  expect(await popup.locator('#choose-folders').evaluate((el) => el.getBoundingClientRect().top)).toBe(buttonTop);

  await popup.click(`#fp-chips [data-folder="${a}"] .chip-x`);
  await expect.poll(() => chosen(popup)).toEqual([b]);
  await popup.close();
});

test('in a short popup the folder list fits above the button, "New folder…" in view', async ({ extContext, extensionId }) => {
  for (let i = 0; i < 12; i++) await newFolder(extContext, `Many ${i}`);
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?short=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  // A real popup is only as tall as its content: a page never clipped before makes a short one.
  const height = await popup.evaluate(() => document.documentElement.scrollHeight);
  await popup.setViewportSize({ width: 380, height });
  await popup.click('#choose-folders');
  const list = popup.locator('#fp-list');
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  await expect(popup.locator('#fp-list .fp-new')).toBeInViewport({ ratio: 1 });
  await popup.screenshot({ path: test.info().outputPath('short-popup.png') });
  await popup.close();
});

test('"New folder…" in the list creates a folder and chooses it', async ({ extContext, extensionId }) => {
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?new=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  const name = `Fresh ${Math.random().toString(36).slice(2, 6)}`;
  await popup.click('#choose-folders');
  await popup.click('#fp-list .fp-new');
  await popup.fill('#fp-list .fp-new-input', name);
  await popup.press('#fp-list .fp-new-input', 'Enter');
  await expect(popup.locator('#fp-chips')).toContainText(name);
  await expect(popup.locator('#fp-list')).toBeHidden();
  await popup.close();
});

test('the popup starts with the cursor in the note, the title filled in', async ({ extContext, extensionId }) => {
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?focus=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  await expect(popup.locator('#title')).toHaveValue('A page');
  // After the folders and earlier clips have loaded too.
  await expect(popup.locator('#fp-chips')).toBeAttached();
  await popup.waitForTimeout(300);
  await expect(popup.locator('#note')).toBeFocused();
  // Typing goes into the note.
  await popup.keyboard.type('Why this one');
  await expect(popup.locator('#note')).toHaveValue('Why this one');
  await popup.close();
});
