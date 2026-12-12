import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from '../support/snaffle.ts';
import { SERVER_URL, SITE, STATE_FILE } from '../support/env.ts';

/** Opens the popup as if `url` were the active tab. */
async function popupFor(context: BrowserContext, extensionId: string, url: string, tabId = 999999) {
  const popup = await context.newPage();
  await popup.addInitScript(([url, id]) => {
    const fake = async () => [{ id, url, title: 'A page', active: true }];
    for (const api of [(globalThis as any).chrome, (globalThis as any).browser]) if (api?.tabs) api.tabs.query = fake;
  }, [url, tabId] as const);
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

/** The ids of the folders the popup has chosen (the chips in its folder field). */
const chosen = (popup: Page) => popup.locator('#ff-field .ff-chip').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.folder));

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
  await expect(fresh.locator('#ff-field .ff-chip')).toHaveCount(0);
  await fresh.close();
});

test('the folder field: the list opens upwards and stays open, × and Backspace take folders off', async ({ extContext, extensionId }) => {
  const a = await newFolder(extContext, 'Alpha');
  const b = await newFolder(extContext, 'Beta');
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?pick=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  const list = popup.locator('.ff-list');
  const fieldTop = await popup.locator('#ff-field').evaluate((el) => el.getBoundingClientRect().top);

  await popup.click('#ff-input');
  await expect(list).toBeVisible();
  // The list opens upwards: it ends above the field.
  expect(await list.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(fieldTop);
  await popup.click(`.ff-list [data-folder="${a}"]`);
  await expect(list).toBeVisible();
  await popup.click(`.ff-list [data-folder="${b}"]`);
  await expect.poll(() => chosen(popup)).toEqual([a, b]);
  await expect(popup.locator(`.ff-list [data-folder="${a}"]`)).toHaveAttribute('aria-selected', 'true');

  await popup.click(`#ff-field [data-folder="${a}"] .ff-chip-x`);
  await expect.poll(() => chosen(popup)).toEqual([b]);
  await popup.focus('#ff-input');
  await popup.keyboard.press('Backspace');
  await expect.poll(() => chosen(popup)).toEqual([]);
  await popup.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(popup.locator('#clip-form')).toBeVisible();
  await popup.close();
});

test('typing finds a folder (Enter adds it) or names a new one (Enter makes it)', async ({ extContext, extensionId }) => {
  const id = await newFolder(extContext, 'Zymurgy');
  const name = await extContext.request
    .get(`${SERVER_URL}/api/folders`, { headers: { Authorization: `Bearer ${(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string }).token}` } })
    .then(async (r) => ((await r.json()) as { id: number; name: string }[]).find((f) => String(f.id) === id)!.name);
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?type=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();

  // Once the folders have loaded.
  await popup.click('#ff-input');
  await expect(popup.locator(`.ff-list [data-folder="${id}"]`)).toBeAttached();
  await popup.fill('#ff-input', name);
  await expect(popup.locator('.ff-list .ff-new')).toHaveCount(0); // an exact name: nothing to make
  await popup.press('#ff-input', 'Enter');
  await expect.poll(() => chosen(popup)).toEqual([id]);
  await expect(popup.locator('#ff-input')).toHaveValue('');

  const fresh = `Fresh ${Math.random().toString(36).slice(2, 6)}`;
  await popup.fill('#ff-input', fresh);
  const lead = popup.locator('.ff-pinned > .ff-new');
  await expect(lead).toHaveText(new RegExp(`^New folder: ${fresh}Enter$`));
  await popup.screenshot({ path: test.info().outputPath('new-folder.png') });
  await popup.press('#ff-input', 'Enter');
  await expect(popup.locator('#ff-field')).toContainText(fresh);
  await expect.poll(async () => (await chosen(popup)).length).toBe(2);
  await popup.close();
});

test('in a short popup the folder list fits above the field', async ({ extContext, extensionId }) => {
  for (let i = 0; i < 12; i++) await newFolder(extContext, `Many ${i}`);
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?short=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  // A real popup is only as tall as its content: a page never clipped before makes a short one.
  const height = await popup.evaluate(() => document.documentElement.scrollHeight);
  await popup.setViewportSize({ width: 380, height });
  await popup.click('#ff-input');
  const list = popup.locator('.ff-list');
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  // Whole rows only: the last one shown isn't cut off.
  const box = await popup.locator('.ff-rows').evaluate((el) => ({ height: el.clientHeight, row: (el.firstElementChild as HTMLElement).offsetHeight }));
  expect(box.height % box.row).toBe(0);
  await expect(popup.locator('.ff-new')).toHaveCount(0); // nothing typed: no "New folder" row
  // Typing a new name adds its row, still in view.
  await popup.keyboard.type('Brand new name');
  await expect(popup.locator('.ff-pinned .ff-new')).toBeInViewport({ ratio: 1 });
  await popup.screenshot({ path: test.info().outputPath('short-popup.png') });
  await popup.close();
});

test('suggestions: folders used for this site come first, one click adds one', async ({ clip, extContext, extensionId }) => {
  const usual = await newFolder(extContext, 'Usual');
  const run = Math.random().toString(36).slice(2, 8);
  for (let i = 0; i < 6; i++) await clip(`/shop.html?usual=${run}${i}`, { folderIds: [usual] });
  await clip(`/shop.html?none=${run}`); // so "last folders used" is none
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?suggest=${run}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  const suggestion = popup.locator(`#ff-suggested [data-folder="${usual}"]`);
  await expect(suggestion).toBeVisible();
  await suggestion.click();
  await expect.poll(() => chosen(popup)).toEqual([usual]);
  await expect(suggestion).toHaveCount(0); // chosen: no longer suggested
  await popup.close();
});

test('the popup starts with the cursor in the note, the title filled in', async ({ extContext, extensionId }) => {
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?focus=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  await expect(popup.locator('#title')).toHaveValue('A page');
  // After the folders and earlier clips have loaded too.
  await expect(popup.locator('#ff-field')).toBeAttached();
  await popup.waitForTimeout(300);
  await expect(popup.locator('#note')).toBeFocused();
  // Typing goes into the note, which can't be resized.
  await popup.keyboard.type('Why this one');
  await expect(popup.locator('#note')).toHaveValue('Why this one');
  expect(await popup.locator('#note').evaluate((el) => getComputedStyle(el).resize)).toBe('none');
  await popup.screenshot({ path: test.info().outputPath('popup.png') });
  await popup.close();
});

test('Clip bookmark, from Clip page\'s arrow, saves the address without the page', async ({ extContext, extensionWorker, extensionId }) => {
  const url = `${SITE}/shop.html?bookmark=${Math.random().toString(36).slice(2, 8)}`;
  const page = await extContext.newPage();
  await page.goto(url, { waitUntil: 'load' });
  const tabId = await extensionWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id, url);
  const popup = await popupFor(extContext, extensionId, url, tabId);
  await expect(popup.locator('#clip-form')).toBeVisible();
  await expect(popup.locator('#clip-menu')).toBeHidden();
  await popup.locator('#title').fill('Bookmarked shop');
  await popup.locator('#clip-more').click();
  await expect(popup.locator('#clip-more')).toHaveAttribute('aria-expanded', 'true');
  // Escape and a click elsewhere close the menu; the arrow opens it again.
  await popup.keyboard.press('Escape');
  await expect(popup.locator('#clip-menu')).toBeHidden();
  await popup.locator('#clip-more').click();
  await popup.locator('#note').click();
  await expect(popup.locator('#clip-menu')).toBeHidden();
  await popup.locator('#clip-more').click();
  await popup.locator('#clip-bookmark').click();
  await expect(popup.locator('#status')).toContainText('Saved as a bookmark.');
  const itemUrl = await popup.locator('#status a').getAttribute('href');
  await popup.close();

  const item = await extContext.newPage();
  await item.goto(itemUrl!);
  await expect(item.locator('.bookmark-only')).toContainText('only the address was saved');
  await expect(item.locator('textarea[name=title]')).toHaveValue('Bookmarked shop');
  await expect(item.locator('.snapshot')).toHaveCount(0);
  await item.close();
  await page.close();
});
