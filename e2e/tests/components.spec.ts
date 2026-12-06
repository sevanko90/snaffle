import { ARCHIVED, expect, test } from '../support/snaffle.ts';

// Extension 0.3.4–0.3.5: web components.

test('web components are saved as declarative shadow DOM', async ({ clip }) => {
  const saved = await clip('/components/components.html');
  const page = saved.page;

  // Open and closed shadow roots both come back as shadow roots in the saved copy.
  await expect(page.locator('#open .inside')).toHaveText(/Open shadow/);
  await expect(page.locator('#closed .inside')).toHaveText(/Closed shadow/);
  expect(await page.locator('#open').evaluate((el) => !!el.shadowRoot)).toBe(true);
  expect(await page.locator('#closed').evaluate((el) => !!el.shadowRoot)).toBe(true);
  await expect(page.locator('#open .inside')).toHaveCSS('color', 'rgb(31, 79, 128)');

  // A shadow root holding an SVG doesn't stop the capture.
  await expect(page.locator('#svg-host .after-svg')).toHaveText('after svg');
  await expect(page.locator('#svg-host circle')).toHaveCount(1);
});

test('shared component styles are archived once', async ({ clip }) => {
  const saved = await clip('/components/components.html');
  const page = saved.page;

  // One constructed stylesheet shared by four chips: four links to the same archived file.
  const chipLinks = await page.locator('shared-chip').evaluateAll((els) =>
    els.map((el) => el.shadowRoot?.querySelector('link[rel=stylesheet]')?.getAttribute('href') ?? null),
  );
  expect(chipLinks).toHaveLength(4);
  expect(chipLinks[0]).toMatch(ARCHIVED);
  expect(new Set(chipLinks).size).toBe(1);
  await expect(page.locator('shared-chip .chip').first()).toHaveCSS('border-radius', '999px');

  // A large <style> repeated in three components: also one file.
  const bigLinks = await page.locator('big-style').evaluateAll((els) =>
    els.map((el) => el.shadowRoot?.querySelector('link[rel=stylesheet]')?.getAttribute('href') ?? null),
  );
  expect(bigLinks[0]).toMatch(ARCHIVED);
  expect(new Set(bigLinks).size).toBe(1);
  await expect(page.locator('big-style .big').first()).toHaveCSS('color', 'rgb(44, 97, 36)');
  // A different large stylesheet gets its own file (the server keeps one file per address).
  const otherLink = await page.locator('#other-big').evaluate((el) => el.shadowRoot?.querySelector('link[rel=stylesheet]')?.getAttribute('href') ?? null);
  expect(otherLink).toMatch(ARCHIVED);
  expect(otherLink).not.toBe(bigLinks[0]);
  await expect(page.locator('#other-big .other')).toHaveCSS('color', 'rgb(83, 55, 138)');
  // The big stylesheet's text appears nowhere in the page itself.
  expect(saved.html).not.toContain('.rule-119');
});

test('component limits: nesting depth, and components far off screen', async ({ clip }) => {
  const saved = await clip('/components/components.html');
  const levels = await saved.page.locator('.level').evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-level'))));
  // Followed 20 deep (levels 25 down to 6), no further.
  expect(levels.length).toBe(20);
  expect(Math.min(...levels)).toBe(6);
  // More than 3 screens down: the element stays, its shadow root isn't saved.
  expect(await saved.page.locator('#far').evaluate((el) => !!el.shadowRoot)).toBe(false);
});

test('looks the same as the original', async ({ clip }) => {
  const saved = await clip('/components/components.html');
  await expect(saved.page).toHaveScreenshot('components.png');
});
