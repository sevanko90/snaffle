import { ARCHIVED, expect, test } from '../support/snaffle.ts';

// Extension 0.3.12 and Server 0.2.9: large stylesheets are kept as files, stored once.

test('large stylesheets are kept as files, in order, with their fonts and images', async ({ clip, extContext }) => {
  const saved = await clip('/styles/stylesheets.html', {
    before: (page) => page.evaluate(async () => { await document.fonts.ready; }),
  });
  const page = saved.page;

  // The site's stylesheet, its print stylesheet and the large <style>: links to files, in the
  // order they were in, the print one still only for printing.
  const links = await page.locator('link[rel=stylesheet]').evaluateAll((els) =>
    els.map((el) => ({ href: el.getAttribute('href') ?? '', media: el.getAttribute('media') })),
  );
  expect(links).toHaveLength(3);
  for (const link of links) expect(link.href).toMatch(ARCHIVED);
  expect(links.map((l) => l.media)).toEqual([null, 'print', null]);
  // Their text isn't in the page; the small <style> is.
  expect(saved.html).not.toContain('.site-119');
  expect(saved.html).not.toContain('.inline-119');
  expect(saved.html).toContain('font: 16px system-ui');

  // The later <style> still wins over the stylesheet before it.
  await expect(page.locator('#lead')).toHaveCSS('color', 'rgb(20, 110, 60)');
  // The font and the background named inside the stylesheet file load.
  const fontLoaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some((f) => f.family.includes('Site Face') && f.status === 'loaded');
  });
  expect(fontLoaded).toBe(true);
  const background = await page.locator('#banner').evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(background).toMatch(ARCHIVED);
  const image = await extContext.request.get(background.match(/url\("?([^")]+)"?\)/)![1]!);
  expect(image.ok()).toBe(true);
  expect(image.headers()['content-type']).toBe('image/png');
});

test('the same stylesheet in two clips is one stored file', async ({ clip }) => {
  const fileIds = async (path: string) => {
    const saved = await clip(path, { before: (page) => page.evaluate(async () => { await document.fonts.ready; }) });
    return saved.page.locator('link[rel=stylesheet]').evaluateAll((els) =>
      els.map((el) => (el.getAttribute('href') ?? '').match(/asset\/([0-9a-f]+)/)?.[1]),
    );
  };
  const first = await fileIds('/styles/stylesheets.html?copy=1');
  const second = await fileIds('/styles/stylesheets.html?copy=2');
  expect(first.every(Boolean)).toBe(true);
  // Same text with the same font and image: the same file, though each clip sent its own copy.
  expect(second).toEqual(first);
});
