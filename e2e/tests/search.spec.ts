import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PASSWORD, SERVER_URL, STATE_FILE, USERNAME } from '../support/env.ts';

// Server 0.3.3: a search match shows in the row even when the saved text has it a few lines down
// (a list of features, say). The row shows two lines of the snippet, and the snippet's line
// breaks used to push the match onto a hidden third line.

const auth = () => ({ Authorization: `Bearer ${(JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { token: string }).token}` });

test('the highlighted match is in view when the text around it is a list', async ({ page, request }) => {
  const word = `zq${Math.random().toString(36).slice(2, 8)}`;
  const text = [
    'Lightweight family tent with a sewn-in groundsheet - keeps out draughts and insects',
    'Spacious living area',
    `Cable entry ${word}`,
    'Internal storage pockets',
    'Two side windows with curtains',
  ].join('\n');
  await request.post(`${SERVER_URL}/api/clips`, {
    headers: auth(),
    data: { url: `https://example.com/tent-${word}`, title: 'Family tent', text },
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${SERVER_URL}/login`);
  await page.fill('input[name=username]', USERNAME);
  await page.fill('input[name=password]', PASSWORD);
  await Promise.all([page.waitForURL(`${SERVER_URL}/`), page.click('button[type=submit]')]);
  await page.goto(`${SERVER_URL}/?q=${word}`);

  const preview = page.locator('.item .item-preview > .text').first();
  const mark = preview.locator('mark');
  await expect(mark).toHaveText(word);
  // The match lies within the clamped (visible) part of the preview.
  const [box, markBox] = await Promise.all([preview.boundingBox(), mark.boundingBox()]);
  expect(markBox!.y + markBox!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
  // One run of text: the list's lines are joined, not kept as line breaks.
  await expect(preview).toContainText(`Spacious living area · Cable entry ${word}`);
});
