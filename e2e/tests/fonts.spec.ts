import { ARCHIVED, expect, test } from '../support/snaffle.ts';
import { SERVER_URL } from '../support/env.ts';

// Extension 0.3.4–0.3.5 and Server 0.2.3: fonts.

test('only the font files the page loaded are kept, and they load in the saved copy', async ({ clip, extContext }) => {
  const saved = await clip('/fonts/fonts.html', {
    before: (page) => page.evaluate(async () => { await document.fonts.ready; }),
  });
  // The format the browser used is archived; the other format and the unused face aren't.
  expect(saved.html).not.toContain('http://127.0.0.1:4401/gen/used-first.ttf');
  expect(saved.html).toContain('http://127.0.0.1:4401/gen/used-second.ttf');
  expect(saved.html).toContain('http://127.0.0.1:4401/gen/unused.ttf');

  // The archived font is served to the owner (the saved page's frame is same-origin, so its
  // requests carry the session; Server 0.3.x), and to no one without it.
  const fontUrl = saved.html.match(/url\("?(asset\/[0-9a-f]+)"?\)/)?.[1];
  expect(fontUrl, 'archived font address').toBeTruthy();
  const response = await extContext.request.get(`${SERVER_URL}/u/1/items/${saved.itemId}/${fontUrl}`);
  expect(response.ok()).toBe(true);
  expect((await fetch(`${SERVER_URL}/u/1/items/${saved.itemId}/${fontUrl}`, { redirect: 'manual' })).ok).toBe(false);

  // And the saved copy really uses it.
  const used = await saved.page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('32px "Used Face"') && [...document.fonts].some((f) => f.family.includes('Used Face') && f.status === 'loaded');
  });
  expect(used).toBe(true);
  expect(ARCHIVED.test(`asset/${fontUrl}`)).toBe(true);
});

test("with a full list of loaded files, one usable format of each font is kept", async ({ clip }) => {
  const saved = await clip('/fonts/fonts-full.html', {
    before: (page) => page.waitForFunction(() => performance.getEntriesByType('resource').length >= 250),
  });
  // Not the old IE format, not both copies: the first format a current browser uses.
  expect(saved.html).toContain('http://127.0.0.1:4401/gen/maybe.eot');
  expect(saved.html).not.toContain('http://127.0.0.1:4401/gen/maybe-first.ttf');
  expect(saved.html).toContain('http://127.0.0.1:4401/gen/maybe-second.ttf');
});

test('a font the page is using is kept even when the list of loaded files has lost it', async ({ clip }) => {
  // Extension 0.4.2: theregister.com's fonts were left out (a script there clears the list).
  const saved = await clip('/fonts/fonts-cleared.html', {
    before: (page) => page.waitForFunction(async () => {
      await document.fonts.ready;
      return !performance.getEntriesByType('resource').some((e) => e.name.includes('cleared'));
    }),
  });
  // Kept: the first format (the others stay as they were, not loaded by the saved copy).
  expect(saved.html).not.toContain('http://127.0.0.1:4401/gen/cleared-first.ttf');
  expect(saved.html).toContain('http://127.0.0.1:4401/gen/cleared-second.ttf');
  // The alphabet the page doesn't use isn't.
  expect(saved.html).toContain('http://127.0.0.1:4401/gen/cleared-cyrillic.ttf');
  const used = await saved.page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some((f) => f.family.includes('Cleared Face') && f.status === 'loaded');
  });
  expect(used).toBe(true);
});
