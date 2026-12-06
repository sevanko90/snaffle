import { expect, test } from '../support/snaffle.ts';
import { SERVER_URL } from '../support/env.ts';

// Page formats: endless feeds, a shop page with a component-built menu.

const scrollToEnd = async (page: import('@playwright/test').Page, times: number) => {
  await page.bringToFront();
  for (let i = 0; i < times; i++) {
    const before = await page.locator('.post').last().getAttribute('data-post');
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await page.waitForFunction((b) => document.querySelector('.post:last-child')?.getAttribute('data-post') !== b, before, { timeout: 10_000 });
  }
};

test('an endless feed is saved as far as it had loaded', async ({ clip }) => {
  let loaded = 0;
  const saved = await clip('/feed.html', {
    before: async (page) => {
      await scrollToEnd(page, 3);
      loaded = await page.locator('.post').count();
    },
  });
  expect(loaded).toBe(40);
  await expect(saved.page.locator('.post')).toHaveCount(loaded);
  await expect(saved.page.locator('.post').last()).toHaveAttribute('data-post', String(loaded));
});

test('a feed that drops posts as you scroll keeps the ones it had at the time', async ({ clip }) => {
  const saved = await clip('/feed.html?window=15', { before: (page) => scrollToEnd(page, 3) });
  await expect(saved.page.locator('.post')).toHaveCount(15);
  await expect(saved.page.locator('.post').first()).toHaveAttribute('data-post', '26');
});

test("a shop page's component-built menu is saved open, with its links", async ({ clip }) => {
  const saved = await clip('/shop.html');
  const page = saved.page;
  await expect(page.locator('shop-menu .logo')).toHaveText('BOOTSHOP');
  await expect(page.locator('shop-menu a[slot=item]')).toHaveCount(3);
  await expect(page.locator('mega-menu .panel')).toBeVisible();
  await expect(page.locator('mega-menu .panel a')).toHaveText(['Boots', 'Socks', 'Laces']);
  // Links point at the original site, absolute.
  await expect(page.locator('mega-menu .panel a').first()).toHaveAttribute('href', 'http://localhost:4400/boots');
  await expect(page).toHaveScreenshot('shop.png');
});

test('the clip page previews the saved copy at desktop width, scaled to fit', async ({ clip, extContext }) => {
  const saved = await clip('/shop.html');
  const item = await extContext.newPage();
  await item.setViewportSize({ width: 1280, height: 900 });
  await item.goto(`${SERVER_URL}/items/${saved.itemId}`);
  const frame = item.locator('[data-snapshot-frame] iframe');
  await expect(frame).toHaveCSS('width', '1280px');
  expect(await frame.evaluate((el) => el.style.transform)).toMatch(/^scale\(0\.\d+\)$/);

  // On a phone the card is narrower than 700 px: the page shows at its real width instead.
  await item.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => frame.evaluate((el) => el.style.transform)).toBe('');
  expect(await frame.evaluate((el) => el.style.width)).toBe('100%');
  await item.close();
});
