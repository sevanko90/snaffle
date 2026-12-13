import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { PASSWORD, SERVER_URL, STATE_FILE, USERNAME } from '../support/env.ts';

// Server 0.3: an item can be in several folders. These go through the website (no extension):
// clips are made with the API, as the extension does.

const auth = () => ({ Authorization: `Bearer ${(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string }).token}` });
const tag = () => Math.random().toString(36).slice(2, 7);

async function folder(request: APIRequestContext, name: string): Promise<number> {
  const res = await request.post(`${SERVER_URL}/api/folders`, { headers: auth(), data: { name: `${name} ${tag()}` } });
  return ((await res.json()) as { id: number }).id;
}

async function clip(request: APIRequestContext, title: string, folderIds: number[]): Promise<number> {
  const res = await request.post(`${SERVER_URL}/api/clips`, {
    headers: auth(),
    data: { url: `https://example.com/${tag()}`, title, text: title, folderIds },
  });
  return ((await res.json()) as { id: number }).id;
}

async function signIn(page: Page) {
  await page.goto(`${SERVER_URL}/login`);
  await page.fill('input[name=username]', USERNAME);
  await page.fill('input[name=password]', PASSWORD);
  await Promise.all([page.waitForURL(`${SERVER_URL}/`), page.click('button[type=submit]')]);
  // These tests are about the sidebar as it is without the reading pane (on by default since
  // Server 0.6.0; beside it, the sidebar can start as a rail of icons with no ⋮ menus).
  await page.evaluate(() => localStorage.setItem('snaffle:reading-pane', '0'));
}

const folderIdsOf = async (page: Page, id: number) => ((await page.getAttribute(`#item-${id}`, 'data-folders')) ?? '').split(' ').filter(Boolean).map(Number);

test('a row shows its first two folders and "+N"; the API lists them all', async ({ page, request }) => {
  const ids = [await folder(request, 'A'), await folder(request, 'B'), await folder(request, 'C'), await folder(request, 'D')];
  const id = await clip(request, `Four folders ${tag()}`, ids);
  await signIn(page);
  await page.goto(`${SERVER_URL}/?folder=${ids[2]}`);
  const row = page.locator(`#item-${id}`);
  await expect(row.locator('.item-folder .folder-chip')).toHaveCount(2);
  await expect(row.locator('.more-folders')).toContainText('+2');
  expect(await folderIdsOf(page, id)).toEqual(ids);
});

test('the clip page chooses folders: ticking keeps the list open, a name saves and closes it', async ({ page, request }) => {
  const a = await folder(request, 'Alpha');
  const b = await folder(request, 'Beta');
  const id = await clip(request, `Choosing ${tag()}`, [a]);
  await signIn(page);
  await page.goto(`${SERVER_URL}/items/${id}`);
  await page.click('.fp-button');
  await page.check(`.fp-option input[value="${b}"]`);
  await expect(page.locator('.fp-list')).toBeVisible();
  await expect(page.locator('.fp-chips .picked')).toHaveCount(2);
  // Unticking Alpha by its name closes the list and saves.
  await Promise.all([page.waitForURL(/saved=1/), page.click(`.fp-option:has(input[value="${a}"]) .fp-name`)]);
  await expect(page.locator('.fp-chips .picked')).toHaveCount(1);
  await expect(page.locator(`.fp-chips .picked[data-folder="${b}"]`)).toBeVisible();
  // × takes it off and saves straight away.
  await Promise.all([page.waitForURL(/saved=1/), page.click('.fp-chips .chip-x')]);
  await expect(page.locator('.fp-chips')).toHaveText('No folder');
});

test('the selection bar adds to a folder and removes from one, listing only folders the items are in', async ({ page, request }) => {
  const a = await folder(request, 'Add');
  const b = await folder(request, 'Other');
  const x = await clip(request, `Sel one ${tag()}`, [a]);
  const y = await clip(request, `Sel two ${tag()}`, []);
  await signIn(page);
  await page.check(`#item-${x} .item-check`);
  await page.check(`#item-${y} .item-check`);
  // "Remove from folder" lists only Add, in one of the two.
  await page.click('.remove-menu .ts-button');
  await expect(page.locator('.remove-menu .ts-option:visible')).toHaveCount(1);
  await expect(page.locator(`.remove-menu .ts-option[data-value="${a}"]`)).toContainText('1 of 2');
  await page.keyboard.press('Escape');
  // Add both to Other.
  await page.click('#bulk .folder-select:not(.remove-menu) .ts-button');
  await Promise.all([page.waitForLoadState('load'), page.click(`#bulk .folder-select:not(.remove-menu) .ts-option[data-value="${b}"]`)]);
  expect(await folderIdsOf(page, x)).toEqual([a, b]);
  expect(await folderIdsOf(page, y)).toEqual([b]);
  // Take x out of Add.
  await page.check(`#item-${x} .item-check`);
  await page.click('.remove-menu .ts-button');
  await Promise.all([page.waitForLoadState('load'), page.click(`.remove-menu .ts-option[data-value="${a}"]`)]);
  expect(await folderIdsOf(page, x)).toEqual([b]);
});

test('"New folder…" in the selection bar adds the ticked items to a new folder', async ({ page, request }) => {
  const x = await clip(request, `New one ${tag()}`, []);
  const y = await clip(request, `New two ${tag()}`, []);
  const name = `Fresh ${tag()}`;
  await signIn(page);
  await page.check(`#item-${x} .item-check`);
  await page.check(`#item-${y} .item-check`);
  const add = '#bulk .folder-select:not(.remove-menu)';
  // Escape goes back to the menu and keeps the ticks.
  await page.click(`${add} .ts-button`);
  await page.click(`${add} .ts-option.new`);
  await expect(page.locator('.bar-new-folder')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.bar-new-folder')).toBeHidden();
  await expect(page.locator(`#item-${x} .item-check`)).toBeChecked();
  // A name and Enter: made, and both items are in it.
  await page.click(`${add} .ts-button`);
  await page.click(`${add} .ts-option.new`);
  await page.fill('.bar-new-folder', name);
  await Promise.all([page.waitForLoadState('load'), page.press('.bar-new-folder', 'Enter')]);
  await expect(page.locator(`#item-${x} .folder-chip`)).toHaveText(name);
  await expect(page.locator(`#item-${y} .folder-chip`)).toHaveText(name);
});

/** Opens a folder's menu in the sidebar and picks an item from it; the dialog opens. */
async function folderMenu(page: Page, folderId: number, item: 'Edit folder…' | 'Delete folder') {
  const row = page.locator('.folder-row', { has: page.locator(`a[href*="folder=${folderId}"]`) });
  await row.hover();
  await row.locator('.folder-menu > summary').click();
  await row.getByRole('menuitem', { name: item }).click();
  await expect(page.locator('#folder-dialog')).toBeVisible();
}

test("deleting a folder from its menu keeps its items, in their other folders or in No folder", async ({ page, request }) => {
  const gone = await folder(request, 'Gone');
  const kept = await folder(request, 'Kept');
  const both = await clip(request, `Both ${tag()}`, [gone, kept]);
  const only = await clip(request, `Only ${tag()}`, [gone]);
  await signIn(page);
  await page.goto(`${SERVER_URL}/?folder=${gone}`);
  await folderMenu(page, gone, 'Delete folder');
  await expect(page.locator('#folder-dialog .delete-step')).toContainText('1 is in other folders too; the other 1 goes to “No folder”.');
  // Deleting the folder being shown goes to Everything.
  await Promise.all([page.waitForURL(`${SERVER_URL}/`), page.click('#folder-dialog .delete-step button[type=submit]')]);
  expect(await folderIdsOf(page, both)).toEqual([kept]);
  expect(await folderIdsOf(page, only)).toEqual([]);
  // No Folders page any more.
  await page.goto(`${SERVER_URL}/folders`);
  expect(page.url()).toBe(`${SERVER_URL}/`);
});

test("editing a folder from its menu comes back to the same page, and the top bar shows the new name and description", async ({ page, request }) => {
  const shown = await folder(request, 'Shown');
  const other = await folder(request, 'Other');
  await signIn(page);
  // Edit another folder than the one shown: the page stays on the one shown.
  await page.goto(`${SERVER_URL}/?folder=${shown}`);
  await folderMenu(page, other, 'Edit folder…');
  const renamed = `Renamed ${tag()}`;
  await page.fill('#folder-dialog input[name=name]', renamed);
  await Promise.all([page.waitForURL(`${SERVER_URL}/?folder=${shown}`), page.click('#folder-dialog .edit-step button.primary')]);
  await expect(page.locator(`.folders-nav a[href*="folder=${other}"] .name`)).toHaveText(renamed);
  // Cancel closes it; then edit the one shown.
  await folderMenu(page, shown, 'Edit folder…');
  await page.click('#folder-dialog .edit-step [data-close-dialog]');
  await expect(page.locator('#folder-dialog')).toBeHidden();
  await folderMenu(page, shown, 'Edit folder…');
  await page.fill('#folder-dialog textarea[name=description]', 'What goes\nin here');
  await Promise.all([page.waitForLoadState('load'), page.click('#folder-dialog .edit-step button.primary')]);
  await expect(page.locator('.library-head h1')).toContainText('Shown');
  await expect(page.locator('.library-head .folder-description')).toHaveText(' · What goes in here');
});

test('New folder… opens the folder dialog, all in the window however many folders there are', async ({ page, request }) => {
  for (let i = 0; i < 40; i++) await folder(request, `Many ${i}`);
  await page.setViewportSize({ width: 1280, height: 700 });
  await signIn(page);
  await page.goto(`${SERVER_URL}/`);
  // The folder list scrolls on its own; New folder… stays in view under it.
  await expect(page.locator('.new-folder')).toBeInViewport({ ratio: 1 });
  expect((await page.locator('.new-folder').boundingBox())!.height).toBe(40);
  await page.click('.new-folder');
  const dialog = page.locator('#folder-dialog');
  await expect(dialog.locator('h2')).toHaveText('New folder');
  await expect(dialog.locator('input[name=name]')).toBeFocused();
  const box = (await dialog.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(700);
  await expect(dialog.getByRole('button', { name: 'Create folder' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('new-folder-dialog.png') });
  // Creating it goes to the new folder, with the colour and description chosen.
  const name = `Made ${tag()}`;
  await page.fill('#folder-dialog input[name=name]', name);
  await page.fill('#folder-dialog textarea[name=description]', 'Made in the dialog');
  await dialog.locator('.look-picker input[name=color][value=green]').check({ force: true });
  await Promise.all([page.waitForURL(/\?folder=\d+$/), page.click('#folder-dialog .edit-step button.primary')]);
  await expect(page.locator('.library-head h1')).toContainText(name);
  await expect(page.locator('.library-head .folder-description')).toHaveText(' · Made in the dialog');
  await expect(page.locator('.folders-nav a.active .tile')).toHaveAttribute('data-color', 'green');
});
