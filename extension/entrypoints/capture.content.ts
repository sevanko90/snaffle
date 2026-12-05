import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { capturePage } from '../utils/capture';
import type { CaptureReply } from '../utils/messages';

// Injected on demand (not on every page) when you click Clip. It listens for a "capture"
// message from the background worker and replies with the page. (Returning the result from
// executeScript would be simpler, but Safari doesn't wait for async results that way.)
declare global {
  interface Window {
    __snaffleCaptureReady?: boolean;
  }
}

export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    if (window.__snaffleCaptureReady) return; // already injected on this page
    window.__snaffleCaptureReady = true;
    browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
      if ((message as { type?: string })?.type !== 'capture') return undefined;
      capturePage()
        .then((page) => sendResponse({ ok: true, page } satisfies CaptureReply))
        .catch((err: unknown) => {
          console.error('[Snaffle] capture failed', err);
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies CaptureReply);
        });
      return true; // reply comes asynchronously
    });
  },
});
