import { ARCHIVED, expect, test } from '../support/snaffle.ts';
import { SITE } from '../support/env.ts';

// Extension 0.3.3–0.3.4: images that load late, or rewrite themselves.

test('lazy-loaded images are saved with their real address, and shown', async ({ clip }) => {
  const saved = await clip('/images/lazy.html');
  const img = (id: string) => saved.page.locator(`#${id}`);

  // data-src with a placeholder in src: the real image is archived, not the blank GIF.
  await expect(img('placeholder')).toHaveAttribute('src', ARCHIVED);
  // lazysizes: archived, and marked loaded so the site's CSS shows it.
  await expect(img('lazysizes')).toHaveAttribute('src', ARCHIVED);
  await expect(img('lazysizes')).toHaveClass(/\blazyloaded\b/);
  await expect(img('lazysizes')).not.toHaveClass(/\blazyload\b/);
  await expect(img('lazysizes')).toHaveCSS('opacity', '1');
  await expect(img('plain')).toHaveAttribute('src', ARCHIVED);
  await expect(saved.page).toHaveScreenshot('lazy.png');

  // Every image actually loads in the saved copy.
  for (const id of ['placeholder', 'lazysizes', 'plain']) {
    expect(await img(id).evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), id).toBe(true);
  }
  // No image in the saved copy points at the original site.
  expect(saved.html).not.toMatch(/\ssrc="http:\/\/127\.0\.0\.1/);
});

test("inline handlers can't overwrite archived images, and are removed", async ({ clip }) => {
  const saved = await clip('/images/onerror.html');
  const img = saved.page.locator('#handled');
  await expect(img).toHaveAttribute('src', ARCHIVED);
  await expect(img).not.toHaveAttribute('data-broken', '1');
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(saved.html).not.toMatch(/\sonerror=/i);
  expect(saved.html).not.toMatch(/\sonclick=/i);
  expect(saved.html).not.toMatch(/href="\s*javascript:/i);
  await expect(saved.page.locator('#js-link')).not.toHaveAttribute('href', /.+/);
  expect(saved.html).not.toContain('<script');
});

test("other extensions' images and links are removed", async ({ clip }) => {
  const saved = await clip('/images/extension-urls.html');
  expect(saved.html).not.toMatch(/(chrome|moz|safari-web)-extension:/);
  await expect(saved.page.locator('#chrome-ext')).toHaveCount(0);
  await expect(saved.page.locator('#moz-ext')).toHaveCount(0);
  await expect(saved.page.locator('#ext-link')).not.toHaveAttribute('href', /.+/);
  await expect(saved.page.locator('#kept')).toHaveAttribute('src', ARCHIVED);
});

test("only the CSS images the page shows are archived, not the whole icon library", async ({ clip }) => {
  const saved = await clip('/images/css-images.html');
  // Shown: a background, a mask and a ::before image.
  for (const name of ['icon-home', 'mask-star', 'badge.png']) {
    const original = new RegExp(`url\\(["']?http://127\\.0\\.0\\.1:4401/gen/${name}`);
    expect(saved.html, `${name} archived`).not.toMatch(original);
  }
  await expect(saved.page.locator('#shown-bg')).toHaveCSS('background-image', ARCHIVED);
  // Not shown: left as the original address (the saved copy never loads it).
  for (const name of ['icon-search', 'icon-user', 'icon-cart', 'mask-heart', 'badge-unused']) {
    expect(saved.html, `${name} not archived`).toContain(`http://127.0.0.1:4401/gen/${name}.png`);
  }
});

test('a clip keeps to its size budget: images nearest the screen first, the rest listed as missing', async ({ clip }) => {
  const run = Math.random().toString(36).slice(2, 8);
  const saved = await clip(`/budget.html?run=${run}`, {
    before: (page) => page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)),
  });
  const src = (n: number) => saved.page.locator(`#img-${n}`).getAttribute('src');
  // The four on screen are kept.
  for (const n of [1, 2, 3, 4]) expect(await src(n), `image ${n}`).toMatch(ARCHIVED);
  // The farthest don't fit.
  for (const n of [12, 13, 14]) expect(await src(n), `image ${n}`).not.toMatch(ARCHIVED);
  const missing = await saved.missing();
  expect(missing.some((m) => m.url.includes(`big-${run}-14.png`) && /over 10 MB/.test(m.reason))).toBe(true);

  // Once full, nothing more is downloaded: the farthest image went out in full once (to the page
  // itself), the nearest twice (the page, then the extension archiving it).
  const sent = async (path: string) =>
    ((await (await fetch(`${SITE}/__requests?path=${path}`)).json()) as { completed: number }).completed;
  expect(await sent(`/gen/big-${run}-1.png`)).toBe(2);
  for (const n of [12, 13, 14]) expect(await sent(`/gen/big-${run}-${n}.png`), `image ${n}`).toBe(1);

  // Nothing past the budget was archived: count the kept images' sizes.
  const kept = await saved.page.locator('img').evaluateAll((imgs: HTMLImageElement[]) => imgs.filter((i) => /\/asset\//.test(i.src)).length);
  expect(kept * 1.5).toBeLessThanOrEqual(10.5);
});

test('images are kept at the size they were shown at, not the size the site sent', async ({ clip }) => {
  const saved = await clip('/images/sizes.html', {
    // The ones that load straight away (the lazy ones below don't load until scrolled to).
    before: (page) =>
      page.waitForFunction(() =>
        ['big', 'natural', 'slide-1', 'slide-2', 'slide-3', 'hidden', 'lightbox', 'popup'].every((id) => {
          const i = document.getElementById(id) as HTMLImageElement;
          return i.complete && i.naturalWidth > 0;
        }),
      ),
  });
  const width = (id: string) =>
    saved.page.locator(`#${id}`).evaluate(async (img: HTMLImageElement) => {
      await img.decode().catch(() => {});
      return img.naturalWidth;
    });
  for (const id of ['big', 'natural', 'slide-1', 'slide-2', 'slide-3', 'hidden', 'lightbox', 'popup', 'hidden-lazy', 'pending', 'far-lazy']) {
    await expect(saved.page.locator(`#${id}`), id).toHaveAttribute('src', ARCHIVED);
  }
  // Shown at 200 px: 400 px (twice over, for sharp screens).
  expect(await width('big')).toBe(400);
  // Already the size shown: untouched.
  expect(await width('natural')).toBe(320);
  // The carousel's shown slide at twice its size; the slides it hides, and hidden images, small.
  expect(await width('slide-1')).toBe(800);
  expect(await width('slide-2')).toBe(480);
  expect(await width('slide-3')).toBe(480);
  expect(await width('hidden')).toBe(480);
  // Laid out but invisible (a closed lightbox or pop-up): small too.
  expect(await width('lightbox')).toBe(480);
  expect(await width('popup')).toBe(480);
  // Not loaded when clipped: by their box on the page (twice over), or small if hidden.
  expect(await width('hidden-lazy')).toBe(480);
  expect(await width('pending')).toBe(500);
  expect(await width('far-lazy')).toBe(600);
  // Smaller files: the 3 MB originals don't fill the clip.
  expect(await saved.missing()).toEqual([]);
});

test('large PNG photos are kept as JPEG (or WebP if transparent); graphics stay PNG', async ({ clip, extContext }) => {
  const saved = await clip('/images/png-photos.html', {
    before: (page) => page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)),
  });
  const kept = async (id: string) => {
    const img = saved.page.locator(`#${id}`);
    const width = await img.evaluate(async (i: HTMLImageElement) => (await i.decode().catch(() => {}), i.naturalWidth));
    const res = await extContext.request.get(await img.evaluate((i: HTMLImageElement) => i.src));
    return { type: res.headers()['content-type'], kb: Math.round((await res.body()).length / 1024), width };
  };
  const photo = await kept('photo');
  expect(photo.type).toBe('image/jpeg');
  expect(photo.width).toBe(400); // same size, only the format changes
  expect(photo.kb).toBeLessThan(100);
  const cutout = await kept('cutout');
  expect(cutout.type).toBe('image/webp');
  expect(cutout.width).toBe(400);
  const graphic = await kept('graphic');
  expect(graphic.type).toBe('image/png');
  expect(graphic.width).toBe(800);
});
