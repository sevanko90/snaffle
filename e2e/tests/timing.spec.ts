import { ARCHIVED, expect, test } from '../support/snaffle.ts';
import { CAPTURE_ACK_MS } from '../../extension/utils/messages.ts';

// Browsers give up on a message answer held open too long: Safari reported "no reply from the
// page" on a big shop page whose files took a minute to download. The capture script must answer
// "capture" at once and send the page separately, however slow the site's files are.

test(`the page answers "capture" within ${CAPTURE_ACK_MS} ms, even when its files take longer`, async ({ clip, extensionWorker }) => {
  test.setTimeout(60_000);
  // Time the answers to the extension's own "capture" messages during a real clip.
  await extensionWorker.evaluate(() => {
    const g = globalThis as typeof globalThis & { __answers?: number[]; __send?: typeof chrome.tabs.sendMessage };
    g.__answers = [];
    g.__send = chrome.tabs.sendMessage;
    chrome.tabs.sendMessage = (async (tabId: number, message: unknown, ...rest: unknown[]) => {
      const start = performance.now();
      const answer = await (g.__send as (...a: unknown[]) => Promise<unknown>)(tabId, message, ...rest);
      if ((message as { type?: string })?.type === 'capture') g.__answers!.push(performance.now() - start);
      return answer;
    }) as typeof chrome.tabs.sendMessage;
  });
  try {
    const started = Date.now();
    const saved = await clip('/slow.html', {
      before: (page) => page.waitForFunction(() => (document.getElementById('slow') as HTMLImageElement).complete),
    });
    // The slow file was waited for and archived: the clip took at least its download time...
    expect(Date.now() - started).toBeGreaterThan(6000);
    await expect(saved.page.locator('#slow')).toHaveAttribute('src', ARCHIVED);
    // ...but the page answered "capture" at once.
    const answers = await extensionWorker.evaluate(() => (globalThis as typeof globalThis & { __answers?: number[] }).__answers ?? []);
    expect(answers.length).toBe(1);
    expect(answers[0]).toBeLessThan(CAPTURE_ACK_MS);
  } finally {
    await extensionWorker.evaluate(() => {
      const g = globalThis as typeof globalThis & { __send?: typeof chrome.tabs.sendMessage };
      if (g.__send) chrome.tabs.sendMessage = g.__send;
    });
  }
});
