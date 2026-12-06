import { expect, test } from '../support/snaffle.ts';
import { SERVER_URL } from '../support/env.ts';

// The main picture for the library (#7).

const loaded = (page: import('@playwright/test').Page) =>
  page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));

/** The clip's main picture as the library loads it: its size and the colour at its centre. */
async function mainPicture(context: import('@playwright/test').BrowserContext, itemId: number) {
  const page = await context.newPage();
  await page.goto(`${SERVER_URL}/`);
  const result = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    try {
      await img.decode();
    } catch {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const [r, g, b] = ctx.getImageData(img.naturalWidth >> 1, img.naturalHeight >> 1, 1, 1).data;
    return { width: img.naturalWidth, rgb: [r, g, b] };
  }, `/items/${itemId}/hero`);
  await page.close();
  return result;
}

test('the product photo is the main picture, not the logo, banner or an image far down', async ({ clip, extContext }) => {
  const saved = await clip('/hero.html', { before: loaded });
  const picture = await mainPicture(extContext, saved.itemId);
  expect(picture, 'a main picture').not.toBeNull();
  // Red: the product photo (the logo is blue, the banner green, the far image yellow).
  const [r, g, b] = picture!.rgb;
  expect(r).toBeGreaterThan(180);
  expect(g).toBeLessThan(80);
  expect(b).toBeLessThan(80);
  // Small enough already: the archived photo itself, no copy.
  expect(picture!.width).toBeGreaterThan(160);
});

test('a large main picture gets a small copy for the library', async ({ clip, extContext }) => {
  const saved = await clip('/hero.html?big=1', { before: loaded });
  const picture = await mainPicture(extContext, saved.itemId);
  expect(picture!.width).toBeLessThanOrEqual(160);
  // The library row shows it.
  const library = await extContext.newPage();
  await library.goto(`${SERVER_URL}/`);
  await expect(library.locator(`#item-${saved.itemId} img.item-hero`)).toBeVisible();
  await library.close();
});

test("a news article's lead photo, in the article's own header, is the main picture", async ({ clip, extContext }) => {
  const saved = await clip('/article.html', { before: loaded });
  const picture = await mainPicture(extContext, saved.itemId);
  expect(picture, 'a main picture').not.toBeNull();
  const [r, g, b] = picture!.rgb;
  expect([r > 180, g < 80, b < 80]).toEqual([true, true, true]); // red: the lead photo, not the masthead
});

test('a page with no suitable picture has none', async ({ clip, extContext }) => {
  const saved = await clip('/scroll.html');
  expect(await mainPicture(extContext, saved.itemId)).toBeNull();
});

test('a canvas (a 360° viewer) is kept as a small picture at the size shown, and can be the main picture', async ({ clip, extContext }) => {
  const saved = await clip('/canvas.html', { before: loaded });
  const viewer = saved.page.locator('#viewer');
  // A picture in the canvas's place, its class kept, at the size and shape it was shown (not
  // the 2000 px square it was drawn at).
  expect(await viewer.evaluate((el) => el.tagName)).toBe('IMG');
  await expect(viewer).toHaveClass('spin');
  const box = (await viewer.boundingBox())!;
  expect(Math.round(box.width)).toBe(600);
  expect(Math.round(box.height)).toBe(400);
  // Stored as a file, not inside the page; shrunk to twice the size shown, as a JPEG or WebP.
  const src = await viewer.evaluate((el: HTMLImageElement) => el.src);
  expect(src).toMatch(/\/asset\/[0-9a-f]+$/);
  expect(saved.html).not.toContain('data:image/png;base64');
  const file = await extContext.request.get(src);
  expect(file.headers()['content-type']).toMatch(/^image\/(webp|jpeg)$/);
  expect((await file.body()).length).toBeLessThan(300 * 1024);
  expect(await viewer.evaluate(async (el: HTMLImageElement) => (await el.decode(), el.naturalWidth))).toBe(1200);
  // A hidden canvas: an empty stand-in.
  await expect(saved.page.locator('#hidden')).toHaveAttribute('src', /^data:image\/svg\+xml,/);
  // The viewer is the main picture (red at the centre; the small photo is green).
  const picture = await mainPicture(extContext, saved.itemId);
  expect(picture!.rgb[0]).toBeGreaterThan(150);
  expect(picture!.rgb[1]).toBeLessThan(100);
});
