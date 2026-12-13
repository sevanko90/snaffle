import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { PASSWORD, SERVER_URL, STATE_FILE, USERNAME } from '../support/env.ts';

// Server 0.3.2: on a wide enough window the library fills it. The page doesn't scroll; only the
// list's rows do (and, in the reading pane, only the saved page). Phones scroll the whole page.

const auth = () => ({ Authorization: `Bearer ${(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string }).token}` });
const tag = () => Math.random().toString(36).slice(2, 7);

/** A folder of `n` clips, oldest first, titled "<prefix> 01" and so on, each with a long text. */
async function folderOfClips(request: APIRequestContext, prefix: string, n: number): Promise<number> {
  const res = await request.post(`${SERVER_URL}/api/folders`, { headers: auth(), data: { name: `${prefix} ${tag()}` } });
  const folderId = ((await res.json()) as { id: number }).id;
  const text = Array.from({ length: 400 }, (_, i) => `Paragraph ${i + 1} of the saved text.`).join('\n\n');
  for (let i = 1; i <= n; i++) {
    await request.post(`${SERVER_URL}/api/clips`, {
      headers: auth(),
      data: { url: `https://example.com/${tag()}`, title: `${prefix} ${String(i).padStart(2, '0')}`, text, folderIds: [folderId] },
    });
  }
  return folderId;
}

async function signIn(page: Page) {
  await page.goto(`${SERVER_URL}/login`);
  await page.fill('input[name=username]', USERNAME);
  await page.fill('input[name=password]', PASSWORD);
  await Promise.all([page.waitForURL(`${SERVER_URL}/`), page.click('button[type=submit]')]);
}

const pageScrolls = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight + 1);
const scrolls = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY === 'auto');

test('a wide window: 15 a page, only the rows scroll, search and pager stay in view', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const folder = await folderOfClips(request, 'Layout', 20);
  await signIn(page);
  await page.evaluate(() => localStorage.setItem('snaffle:reading-pane', '0'));
  await page.goto(`${SERVER_URL}/?folder=${folder}`);

  await expect(page.locator('#results .item')).toHaveCount(15);
  await expect(page.locator('#results .pager-count')).toContainText('1–15 of 20');
  expect(await pageScrolls(page)).toBe(false);
  expect(await scrolls(page, '#results .items')).toBe(true);

  await page.locator('#results .items').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(page.locator('form.search input[type=search]')).toBeInViewport();
  await expect(page.locator('#results .pager')).toBeInViewport();
  await expect(page.locator('#results .item').last()).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('wide.png') });
});

test('the reading pane: only the saved text scrolls, and Next goes on to the next page', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const folder = await folderOfClips(request, 'Pane', 20);
  await signIn(page);
  await page.evaluate(() => localStorage.setItem('snaffle:reading-pane', '1'));
  await page.goto(`${SERVER_URL}/?folder=${folder}`);

  // Newest first: page 1 is 20 down to 06; its last row is 06.
  const last = page.locator('#results .item').last();
  await expect(last).toContainText('Pane 06');
  await last.click();
  await expect(page.locator('#pane .title-input')).toHaveValue('Pane 06');
  expect(await pageScrolls(page)).toBe(false);
  expect(await scrolls(page, '#pane .saved-text')).toBe(true);
  await page.locator('#pane .saved-text').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(page.locator('#pane .title-input')).toBeInViewport();
  await expect(page.locator('#pane .clip-toolbar')).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('pane.png') });

  await page.click('#pane [data-pane-step="1"]');
  await expect(page.locator('#pane .title-input')).toHaveValue('Pane 05');
  await expect(page).toHaveURL(/page=2/);
  await expect(page.locator('#results .item[aria-current]')).toContainText('Pane 05');

  await page.click('#pane [data-pane-step="-1"]');
  await expect(page.locator('#pane .title-input')).toHaveValue('Pane 06');
  await expect(page.locator('#results .item[aria-current]')).toBeInViewport();
});

test('a phone scrolls the whole page, as before', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const folder = await folderOfClips(request, 'Phone', 15);
  await signIn(page);
  await page.goto(`${SERVER_URL}/?folder=${folder}`);
  await expect(page.locator('#results .item')).toHaveCount(15);
  expect(await pageScrolls(page)).toBe(true);
  expect(await scrolls(page, '#results .items')).toBe(false);
});

test('switching the reading pane on and off moves neither the top bar nor the list', async ({ page, request }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const folder = await folderOfClips(request, 'Still', 3);
  await signIn(page);
  await page.evaluate(() => localStorage.setItem('snaffle:reading-pane', '0'));
  await page.goto(`${SERVER_URL}/?folder=${folder}`);
  const where = () =>
    page.evaluate(() =>
      ['.brand', '.library-head', 'form.search', '.pane-toggle', '.topbar nav', '#results .item-list', '#results .item-title']
        .map((sel) => {
          const r = document.querySelector(sel)!.getBoundingClientRect();
          return `${sel} ${Math.round(r.left)},${Math.round(r.top)}`;
        }),
    );
  const off = await where();
  await page.click('.pane-toggle');
  await expect(page.locator('#pane .item-page')).toBeVisible();
  const on = await where();
  await page.click('.pane-toggle');
  await expect(page.locator('#pane')).toBeHidden();
  expect(on).toEqual(off);
  expect(await where()).toEqual(off);
});

test('the sidebar can shrink to folder icons for a wider list, and stays that way', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const folder = await folderOfClips(request, 'Rail', 2);
  await signIn(page);
  await page.evaluate(() => {
    localStorage.removeItem('snaffle:sidebar');
    localStorage.setItem('snaffle:reading-pane', '0'); // the list alone takes the room the rail frees
  });
  await page.goto(`${SERVER_URL}/?folder=${folder}`);
  const width = (sel: string) => page.locator(sel).evaluate((el) => el.getBoundingClientRect().width);
  const listBefore = await width('#results .item-list');
  expect(await width('.sidebar')).toBe(220);

  await page.click('.rail-toggle');
  await expect(page.locator('.rail-toggle')).toHaveAttribute('aria-pressed', 'true');
  expect(await width('.sidebar')).toBe(52);
  expect(await width('#results .item-list')).toBe(listBefore + 168);
  await expect(page.locator('.folders-nav .name').first()).toBeHidden();
  await expect(page.locator('.topbar .brand-name')).toBeHidden();
  // The bar still starts over the list.
  const [bar, list] = await Promise.all([page.locator('.library-head').boundingBox(), page.locator('#results .item-list').boundingBox()]);
  expect(Math.round(bar!.x)).toBe(Math.round(list!.x));
  await page.screenshot({ path: test.info().outputPath('rail.png') });

  // Remembered.
  await page.reload();
  expect(await width('.sidebar')).toBe(52);
  await page.click('.rail-toggle');
  expect(await width('.sidebar')).toBe(220);
  await expect(page.locator('.folders-nav .name').first()).toBeVisible();
});

test('with the pane open in a narrow window, the folder icons still open out and have a +', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const folder = await folderOfClips(request, 'Narrow', 2);
  await signIn(page);
  await page.evaluate(() => {
    localStorage.removeItem('snaffle:sidebar');
    localStorage.setItem('snaffle:reading-pane', '1');
  });
  await page.goto(`${SERVER_URL}/?folder=${folder}`);
  const width = (sel: string) => page.locator(sel).evaluate((el) => el.getBoundingClientRect().width);
  await expect(page.locator('#pane .item-page')).toBeVisible();

  // Icons by default, with the button and a + for a new folder.
  expect(await width('.sidebar')).toBe(52);
  await expect(page.locator('.rail-toggle')).toBeVisible();
  await expect(page.locator('.rail-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.new-folder')).toBeVisible();
  expect(await width('.new-folder')).toBe(38);
  await page.click('.new-folder');
  await expect(page.locator('#folder-dialog')).toBeVisible();
  await page.click('#folder-dialog [data-close-dialog]');

  // Opened out: names show, the list and pane make room.
  await page.click('.rail-toggle');
  expect(await width('.sidebar')).toBe(220);
  await expect(page.locator('.folders-nav .name').first()).toBeVisible();
  const [list, pane] = await Promise.all([page.locator('#results .item-list').boundingBox(), page.locator('#pane').boundingBox()]);
  expect(list!.width).toBeGreaterThanOrEqual(320);
  expect(pane!.x + pane!.width).toBeLessThanOrEqual(1280);
  await page.screenshot({ path: test.info().outputPath('narrow-open.png') });

  // Not remembered: closing the pane goes back to the usual choice (names), and reopening it to icons.
  expect(await page.evaluate(() => localStorage.getItem('snaffle:sidebar'))).toBeNull();
  await page.click('.pane-toggle');
  expect(await width('.sidebar')).toBe(220);
  await page.click('.pane-toggle');
  expect(await width('.sidebar')).toBe(52);
});

test('the splitter: dragging it widens the list, keys move it, it is remembered, double-click resets', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const folder = await folderOfClips(request, 'Split', 3);
  await signIn(page);
  await page.evaluate(() => {
    localStorage.setItem('snaffle:reading-pane', '1');
    localStorage.removeItem('snaffle:list-share');
  });
  await page.goto(`${SERVER_URL}/?folder=${folder}`);
  const list = page.locator('.home > .content');
  const split = page.locator('.pane-split');
  await expect(split).toBeVisible();
  const before = (await list.boundingBox())!.width;

  const box = (await split.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const dragged = (await list.boundingBox())!.width;
  expect(dragged).toBeGreaterThan(before + 140);
  expect(dragged).toBeLessThan(before + 160);

  await split.focus();
  await page.keyboard.press('ArrowLeft');
  expect((await list.boundingBox())!.width).toBeLessThan(dragged - 10);
  await page.keyboard.press('Home');
  expect(Math.round((await list.boundingBox())!.width)).toBe(340);

  await page.keyboard.press('End');
  const widest = (await list.boundingBox())!.width;
  await page.screenshot({ path: test.info().outputPath('splitter-end.png') });
  await page.reload();
  expect(Math.abs((await list.boundingBox())!.width - widest)).toBeLessThan(2);
  expect(Math.round((await page.locator('#pane').boundingBox())!.width)).toBe(460);

  await split.dblclick();
  expect(Math.abs((await list.boundingBox())!.width - before)).toBeLessThan(2);
  expect(await page.evaluate(() => localStorage.getItem('snaffle:list-share'))).toBeNull();
});
