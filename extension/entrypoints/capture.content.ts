import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { capturePage } from '../utils/capture';
import type { CaptureDone, CaptureReply, CaptureStarted } from '../utils/messages';

// Injected on demand (not on every page) when you click Clip. It listens for a "capture"
// message from the background worker, answers at once that it has started, and sends the page
// in a "capture-done" message when it's read (see CAPTURE_ACK_MS). (Returning the result from
// executeScript would be simpler, but Safari doesn't wait for async results that way.)
type Listener = Parameters<typeof browser.runtime.onMessage.addListener>[0];
declare global {
  interface Window {
    /** The listener the last injection added: replaced by each injection, so a tab clipped before
     * the extension updated gets the new capture code rather than keeping the old one. */
    __snaffleCapture?: Listener;
  }
}

export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main() {
    const previous = window.__snaffleCapture;
    if (previous) {
      try {
        browser.runtime.onMessage.removeListener(previous);
      } catch {
        // From an extension instance that has since been reloaded: already gone.
      }
    }
    const listener: Listener = (message: unknown, _sender, sendResponse) => {
      if ((message as { type?: string })?.type !== 'capture') return undefined;
      sendResponse({ started: true } satisfies CaptureStarted);
      const done = (reply: CaptureReply) => browser.runtime.sendMessage({ type: 'capture-done', reply } satisfies CaptureDone);
      capturePage()
        .then((page) => done({ ok: true, page }))
        .catch((err: unknown) => {
          console.error('[Snaffle] capture failed', err);
          return done({ ok: false, error: err instanceof Error ? err.message : String(err) });
        })
        .catch((err: unknown) => console.error('[Snaffle] could not send the page', err));
      return undefined;
    };
    window.__snaffleCapture = listener;
    browser.runtime.onMessage.addListener(listener);
  },
});
