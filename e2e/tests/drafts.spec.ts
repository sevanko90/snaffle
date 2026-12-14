import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, SERVER_URL, STATE_FILE, USERNAME } from '../support/env.ts';

// Unsaved changes to a clip or note are kept in the browser as a draft: opening another item in
// the reading pane, or leaving the page, doesn't lose them.

const auth = () => ({ Authorization: `Bearer ${(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string }).token}` });
const tag = () => Math.random().toString(36).slice(2, 7);

async function signIn(page: Page, pane: boolean) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${SERVER_URL}/login`);
  await page.fill('input[name=username]', USERNAME);
  await page.fill('input[name=password]', PASSWORD);
  await Promise.all([page.waitForURL(`${SERVER_URL}/`), page.click('button[type=submit]')]);
  await page.evaluate((on) => localStorage.setItem('snaffle:reading-pane', on ? '1' : '0'), pane);
}

/** A note, made as the website makes one (signed in: the page's cookies). */
async function note(page: Page, title: string, text: string): Promise<number> {
  const res = await page.request.post(`${SERVER_URL}/notes`, {
    form: { title, note: text },
    headers: { Origin: SERVER_URL, Accept: 'application/json' },
  });
  return ((await res.json()) as { id: number }).id;
}

/** Saving an item somewhere else: another tab or computer. */
async function saveElsewhere(page: Page, id: number, title: string, text: string) {
  const res = await page.request.post(`${SERVER_URL}/items/${id}`, { form: { title, note: text }, headers: { Origin: SERVER_URL }, maxRedirects: 0 });
  expect(res.status()).toBe(302);
}

const pane = (page: Page) => page.locator('#pane');
const open = (page: Page, id: number) => page.click(`#item-${id} .item-title`);
const title = (page: Page) => pane(page).locator('textarea[name=title]');

async function typeInNote(page: Page, words: string) {
  await pane(page).locator('.note-edit').click();
  const editor = pane(page).locator('.ProseMirror');
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(words);
}

test('a note edited in the reading pane keeps its changes when another note is opened', async ({ page }) => {
  await signIn(page, true);
  const name = `Drafted ${tag()}`;
  const a = await note(page, name, 'First words.');
  const b = await note(page, `Other ${tag()}`, 'Something else.');
  await page.goto(`${SERVER_URL}/`);

  await open(page, a);
  await expect(title(page)).toHaveValue(name);
  await typeInNote(page, ' And more');
  await title(page).fill(`${name} edited`);

  // Straight to another note: nothing saved, but the row says there's a draft.
  await open(page, b);
  await expect(title(page)).toHaveValue(/^Other /);
  await expect(page.locator(`#item-${a} .draft-badge`)).toBeVisible();
  await expect(page.locator(`#item-${b} .draft-badge`)).toHaveCount(0);

  // Back again: the changes are there, in editing, and the line says so.
  await open(page, a);
  await expect(pane(page).locator('.draft-line.info')).toContainText('Your unsaved changes are back.');
  await expect(title(page)).toHaveValue(`${name} edited`);
  await expect(pane(page).locator('.ProseMirror')).toContainText('First words. And more');
  await expect(pane(page).locator('.save-row')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('restored.png') });

  // Discard: the note as saved, and no draft.
  await pane(page).locator('.draft-line button', { hasText: 'Discard' }).click();
  await expect(pane(page).locator('.draft-line')).toHaveCount(0);
  await expect(title(page)).toHaveValue(name);
  await expect(page.locator(`#item-${a} .draft-badge`)).toHaveCount(0);
  expect(await page.evaluate((id) => localStorage.getItem(`snaffle:draft:${id}`), a)).toBeNull();
});

test('a note saved elsewhere since the draft: Saved / Mine, then Save mine as a new note', async ({ page }) => {
  await signIn(page, true);
  const name = `Clash ${tag()}`;
  const a = await note(page, name, 'First words.');
  const b = await note(page, `Other ${tag()}`, 'Something else.');
  await page.goto(`${SERVER_URL}/`);

  await open(page, a);
  await typeInNote(page, ' Mine too');
  await open(page, b);
  await expect(page.locator(`#item-${a} .draft-badge`)).toBeVisible();
  await saveElsewhere(page, a, `${name} (theirs)`, 'Their words.');

  await open(page, a);
  const line = pane(page).locator('.draft-line.warn');
  await expect(line).toContainText('saved somewhere else after your draft');
  await expect(line.getByRole('button', { name: 'Mine', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(title(page)).toHaveValue(name);
  await expect(pane(page).locator('.ProseMirror')).toContainText('First words. Mine too');
  await pane(page).screenshot({ path: test.info().outputPath('mine.png') });

  // Saved: theirs, as read, with nothing to save.
  await line.getByRole('button', { name: 'Saved', exact: true }).click();
  await expect(title(page)).toHaveValue(`${name} (theirs)`);
  await expect(pane(page).locator('.note-view')).toContainText('Their words.');
  await expect(pane(page).locator('.ProseMirror')).toBeHidden();
  await expect(pane(page).locator('.save-row')).toBeHidden();
  await expect(line.locator('.draft-actions')).toBeHidden();
  await pane(page).screenshot({ path: test.info().outputPath('saved.png') });

  // Mine again, then keep both: the draft becomes a note of its own.
  await line.getByRole('button', { name: 'Mine', exact: true }).click();
  await expect(title(page)).toHaveValue(name);
  await line.getByRole('button', { name: 'Save mine as a new note' }).click();
  await expect(title(page)).toHaveValue(`${name} (my draft)`);
  await expect(pane(page).locator('.note-view')).toContainText('First words. Mine too');
  await expect(page.locator(`#item-${a} .draft-badge`)).toHaveCount(0);

  // Theirs is as they saved it.
  await open(page, a);
  await expect(title(page)).toHaveValue(`${name} (theirs)`);
  await expect(pane(page).locator('.draft-line')).toHaveCount(0);
});

test("a clip's note on its own page comes back after leaving, and Save ends the draft", async ({ page, request }) => {
  const res = await request.post(`${SERVER_URL}/api/clips`, {
    headers: auth(),
    data: { url: `https://example.com/${tag()}`, title: `Clip ${tag()}`, text: 'Text.' },
  });
  const { id } = (await res.json()) as { id: number };
  await signIn(page, false);
  await page.goto(`${SERVER_URL}/items/${id}`);
  // No note yet: the field starts in editing.
  await page.fill('textarea[name=note]', 'Why I kept this');
  await page.goto(`${SERVER_URL}/`);
  await expect(page.locator(`#item-${id} .draft-badge`)).toBeVisible();

  await page.goto(`${SERVER_URL}/items/${id}`);
  await expect(page.locator('.draft-line.info')).toBeVisible();
  await expect(page.locator('textarea[name=note]')).toHaveValue('Why I kept this');

  await Promise.all([page.waitForURL(/saved=1/), page.click('.save-row button[type=submit]')]);
  await expect(page.locator('.note-view')).toContainText('Why I kept this');
  await expect(page.locator('.draft-line')).toHaveCount(0);
  expect(await page.evaluate((i) => localStorage.getItem(`snaffle:draft:${i}`), id)).toBeNull();
});
