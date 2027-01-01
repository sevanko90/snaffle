import { expect, test, type Saved } from '../support/snaffle.ts';

// Photo carousels that slide by scrolling a box (victorianplumbing.co.uk): the scroll position
// isn't part of the page's markup, so the saved copy showed the copy of the LAST photo that loop
// carousels put first. The saved copy shows the first photo, the one that matters on a shop page.

/** Which slide's photo fills the carousel in the saved copy (its centre is inside the box). */
const shownSlide = (saved: Saved) =>
  saved.page.locator('#gallery').evaluate((gallery) => {
    const box = gallery.getBoundingClientRect();
    const shown = [...gallery.querySelectorAll('img')].filter((img) => {
      const r = img.getBoundingClientRect();
      const x = r.left + r.width / 2;
      return x > box.left && x < box.right;
    });
    return shown.map((img) => `${img.alt} (${img.parentElement!.getAttribute('data-slide') ?? 'copy'})`);
  });

test('a loop carousel is saved showing its first photo', async ({ clip }) => {
  const saved = await clip('/carousel.html');
  expect(await shownSlide(saved)).toEqual(['Slide A (a)']);
  await expect(saved.page).toHaveScreenshot('carousel.png');
});

test('a carousel swiped along is saved showing its first photo', async ({ clip }) => {
  const saved = await clip('/carousel.html', {
    before: (page) => page.locator('#gallery').evaluate((el) => (el.scrollLeft = 1200)),
  });
  expect(await shownSlide(saved)).toEqual(['Slide A (a)']);
});

for (const [what, slide] of [['as it opens', 4], ['swiped along', 6]] as const) {
  test(`a loop carousel with every slide copied, one a video, is saved showing its first photo (${what})`, async ({ clip }) => {
    const saved = await clip('/carousel-full-loop.html', {
      before: (page) => page.locator('#gallery').evaluate((el, n) => (el.scrollLeft = n * 400), slide),
    });
    // The real first slide, not its copy: the copy's photo is still invisible (nike.com).
    expect(await shownSlide(saved)).toEqual(['Slide A (a)']);
    await expect(saved.page.locator('[data-slide=a] img')).toHaveCSS('opacity', '1');
  });
}

test('a box scrolled by script that is not a carousel stays where it was', async ({ clip }) => {
  const saved = await clip('/carousel.html');
  const ticker = await saved.page.locator('#ticker').boundingBox();
  const three = await saved.page.locator('#three').boundingBox();
  expect(Math.abs(three!.x - ticker!.x)).toBeLessThan(3);
});
