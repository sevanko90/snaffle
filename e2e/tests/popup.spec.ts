import { expect, test } from '../support/snaffle.ts';
import { SERVER_URL } from '../support/env.ts';

// Snaffle's own pages: no clipping offered.

test("the popup doesn't offer to clip your own Snaffle server", async ({ extContext, extensionId }) => {
  const popup = await extContext.newPage();
  // The popup clips the active tab; make that a page of the test server.
  await popup.addInitScript((url) => {
    const fake = async () => [{ id: 999999, url, title: 'Everything · Snaffle', active: true }];
    for (const api of [(globalThis as any).chrome, (globalThis as any).browser]) if (api?.tabs) api.tabs.query = fake;
  }, `${SERVER_URL}/`);
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.locator('#status')).toContainText('This is your Snaffle server');
  await expect(popup.locator('#clip-form')).toBeHidden();
  await popup.close();
});
