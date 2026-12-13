import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PASSWORD, SERVER_URL, STATE_FILE, USERNAME } from '../support/env.ts';

// Server 0.7.2: a note's table keeps its words whole (a narrow column showed "watts/m" one letter a
// line, as the note's other text may break anywhere); long links give up their width instead.

const auth = () => ({ Authorization: `Bearer ${(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string }).token}` });
const url = (n: number) => `https://shop${n}.example.com/products/a-very-long-product-name-with-lots-of-words-${'x'.repeat(40)}?ref=abcdefghijklmnopqrstuvwxyz0123456789`;
const note = [
  '| item | watts/m | leds/m | lumens/m | notes | url |',
  '| --- | --- | --- | --- | --- | --- |',
  `| strip one (laid sideways) | 14.4w/m | 192 | 450 | £24/m, a sealed strip 13 mm wide with a 115 degree angle | ${url(1)} |`,
  `| strip two | 19.2 | 288 | 832 (with everything lit) | RGB 2700K-6500K, 90 CRI, 3.2 A per 5 m, 120 degree angle | ${url(2)} |`,
].join('\n');

test('a note table: words stay whole in narrow columns, long links wrap', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const res = await request.post(`${SERVER_URL}/api/clips`, {
    headers: auth(),
    data: { url: `https://example.com/${Math.random().toString(36).slice(2)}`, title: 'Table note', text: 'Text.', note },
  });
  const { id } = (await res.json()) as { id: number };
  await page.goto(`${SERVER_URL}/login`);
  await page.fill('input[name=username]', USERNAME);
  await page.fill('input[name=password]', PASSWORD);
  await Promise.all([page.waitForURL(`${SERVER_URL}/`), page.click('button[type=submit]')]);
  await page.evaluate(() => localStorage.setItem('snaffle:reading-pane', '0'));
  await page.goto(`${SERVER_URL}/items/${id}`);

  const table = page.locator('.note-view table');
  await expect(table).toBeVisible();
  // Each short header ("watts/m") on one line: its cell is no taller than the "item" header's.
  const heights = await table.locator('th').evaluateAll((ths) => ths.map((th) => th.getBoundingClientRect().height));
  expect(Math.max(...heights)).toBeLessThan(heights[0] + 1);
  // Numbers whole too: "14.4w/m" on one line.
  const cell = table.locator('td', { hasText: '14.4w/m' });
  const lineHeight = await cell.evaluate((td) => parseFloat(getComputedStyle(td).lineHeight));
  const range = await cell.evaluate((td) => {
    const r = document.createRange();
    r.selectNodeContents(td);
    return r.getBoundingClientRect().height;
  });
  expect(range).toBeLessThan(lineHeight * 1.5);
  // And the table fits: no sideways scrolling needed.
  expect(await table.evaluate((t) => t.scrollWidth <= t.clientWidth + 1)).toBe(true);
  await table.screenshot({ path: test.info().outputPath('table.png') });
});
