import { expect, test } from '../support/snaffle.ts';

// Extension 0.3.5–0.3.6: "Where you were".

test('no "Where you were" link when clipped at the top', async ({ clip }) => {
  const saved = await clip('/scroll.html');
  await expect(saved.page.locator('#snaffle-jump')).toHaveCount(0);
});

test('"Where you were" links to the part of the page you were reading', async ({ clip }) => {
  const saved = await clip('/scroll.html', {
    before: async (page) => {
      await page.locator('[data-part="8"]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.waitForTimeout(100);
    },
  });
  const link = saved.page.locator('#snaffle-jump a');
  await expect(link).toHaveText(/Where you were/);
  await expect(link).toHaveAttribute('target', '_self');
  const href = (await link.getAttribute('href'))!;
  expect(href.startsWith('#')).toBe(true);

  // It points at a content block in the saved copy: a section near part 8, not the sticky header.
  const target = saved.page.locator(`[id="${decodeURIComponent(href.slice(1))}"]`);
  await expect(target).toHaveCount(1);
  const part = Number(await target.evaluate((el) => el.closest('[data-part]')?.getAttribute('data-part') ?? el.querySelector('[data-part]')?.getAttribute('data-part') ?? '0'));
  expect(part).toBeGreaterThanOrEqual(7);
  expect(part).toBeLessThanOrEqual(9);

  // Following it stays on the page and scrolls there.
  const before = saved.page.url();
  await link.click();
  await expect.poll(() => saved.page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  expect(saved.page.url().split('#')[0]).toBe(before.split('#')[0]);
});
