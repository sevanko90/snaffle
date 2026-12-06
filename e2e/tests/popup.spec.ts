import { readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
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

test('clipping a page again starts in the folder of its latest clip', async ({ clip, extContext, extensionId }) => {
  const { token } = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string };
  const res = await extContext.request.post(`${SERVER_URL}/api/folders`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { name: `Taps ${Math.random().toString(36).slice(2, 6)}` },
  });
  const folder = (await res.json()) as { id: number };
  const run = Math.random().toString(36).slice(2, 8);

  // Clip page A into the folder, then page B into no folder (so "last folder used" is none).
  await clip(`/shop.html?a=${run}`, { folderId: String(folder.id) });
  await clip(`/shop.html?b=${run}`);

  const again = await popupFor(extContext, extensionId, `${SITE}/shop.html?a=${run}`);
  await expect(again.locator('#already')).toBeVisible();
  await expect(again.locator('#folder')).toHaveValue(String(folder.id));
  await again.close();

  // A page never clipped keeps the last folder used.
  const fresh = await popupFor(extContext, extensionId, `${SITE}/shop.html?c=${run}`);
  await expect(fresh.locator('#clip-form')).toBeVisible();
  await expect(fresh.locator('#folder')).toHaveValue('');
  await fresh.close();
});

test('the popup starts with the cursor in the note, the title filled in', async ({ extContext, extensionId }) => {
  const popup = await popupFor(extContext, extensionId, `${SITE}/shop.html?focus=${Math.random().toString(36).slice(2, 6)}`);
  await expect(popup.locator('#clip-form')).toBeVisible();
  await expect(popup.locator('#title')).toHaveValue('A page');
  // After the folders and earlier clips have loaded too.
  await expect(popup.locator('#folder')).toBeAttached();
  await popup.waitForTimeout(300);
  await expect(popup.locator('#note')).toBeFocused();
  // Typing goes into the note.
  await popup.keyboard.type('Why this one');
  await expect(popup.locator('#note')).toHaveValue('Why this one');
  await popup.close();
});
