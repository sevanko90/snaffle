import { networkInterfaces } from 'node:os';
import { chromium, expect, test } from '@playwright/test';
import { SERVER_PORT } from '../support/env.ts';

// Server 0.2.12: the website over plain HTTP at an address that isn't localhost (a NAS at
// http://nas:8787). Browsers send no Sec-Fetch-Site there, so the form check relies on Origin,
// which "Referrer-Policy: no-referrer" turned into "null": every form was "Forbidden".

/** This machine's address on its network (not localhost, which browsers treat as secure). */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  throw new Error('no network address');
}

test('forms work over plain HTTP at a network address (sign-in answers, not "Forbidden")', async () => {
  const browser = await chromium.launch({ args: ['--disable-features=HttpsUpgrades'] });
  try {
    const page = await browser.newPage();
    const posts: (string | undefined)[] = [];
    page.on('request', (r) => r.method() === 'POST' && posts.push(r.headers()['origin']));
    const base = `http://${lanAddress()}:${SERVER_PORT}`;
    await page.goto(`${base}/login`);
    const form = page.locator('form[method=post]').first();
    await form.evaluate((f: HTMLFormElement) => {
      for (const el of Array.from(f.elements) as HTMLInputElement[]) {
        if (el.name === 'username') el.value = 'nobody';
        else if (el.type === 'password') el.value = 'not-the-password';
      }
    });
    await Promise.all([page.waitForNavigation(), form.evaluate((f: HTMLFormElement) => f.submit())]);
    expect(posts).toEqual([base]); // the real origin, not "null"
    await expect(page.locator('body')).not.toHaveText(/^\s*Forbidden\s*$/);
    // The sign-in page again, saying the details were wrong.
    await expect(page.locator('form[method=post]').first()).toBeVisible();
  } finally {
    await browser.close();
  }
});
