import { defineContentScript } from 'wxt/utils/define-content-script';
import { capturePage } from '../utils/capture';

// Injected on demand (not on every page) when you click Clip. The value main() returns is
// handed back to browser.scripting.executeScript in the background worker.
export default defineContentScript({
  matches: ['<all_urls>'],
  registration: 'runtime',
  main: () => capturePage(),
});
