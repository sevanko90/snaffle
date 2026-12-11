import type { Context } from 'hono';
import { PRINT_LINK_SECONDS } from '../crypto.ts';
import { isPdf } from '../pdftext.ts';

// How saved pages and archived files are sent: the owner's routes (web.tsx) and a share's
// (share.tsx) both use these, so a share gets exactly the same sandbox as the owner.

// text/css: stylesheets the extension archives for web components in the saved page.
export const SAFE_TYPES = /^(text\/css|image\/(png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon|bmp)|font\/[\w-]+|application\/(font-woff2?|x-font-\w+|vnd\.ms-fontobject)|audio\/[\w.+-]+|video\/[\w.+-]+)$/;

const FILE_SANDBOX = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/**
 * One of an item's files (a saved page's archived file, or a picture or PDF in a note), already
 * checked as one the request may have. `signed`: the print export's hour-long address (no
 * session; cross-origin fonts, and a PDF only as a sandboxed download).
 */
export function sendFile(c: Context, asset: { content: Buffer; mime: string }, { signed }: { signed: boolean }) {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (asset.mime === 'application/pdf' && isPdf(asset.content) && !signed) {
    // A note's PDF, for the browser's own viewer, which won't open under a sandbox. The viewer is
    // the browser's (its PDF scripting, if any, runs in the viewer's own sandbox, not as this
    // site); framed only by this site. ?name=<name> names it (the viewer's title and Save);
    // ?download=<name> saves it straight away.
    const download = c.req.query('download');
    const name = (download ?? c.req.query('name') ?? '').replace(/[\u0000-\u001f"\\/]/g, '').trim();
    c.header('Content-Type', 'application/pdf');
    c.header('Content-Security-Policy', "frame-ancestors 'self'");
    c.header('X-Frame-Options', 'SAMEORIGIN');
    if (name) c.header('Content-Disposition', `${download === undefined ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
    return c.body(new Uint8Array(asset.content));
  }
  // Files are untrusted (an SVG can contain scripts): sandbox them, never sniff types.
  c.header('Content-Type', SAFE_TYPES.test(asset.mime) ? asset.mime : 'application/octet-stream');
  c.header('Content-Security-Policy', FILE_SANDBOX);
  if (signed) {
    // The export has an opaque origin, so its font requests are cross-origin, and browsers only
    // use cross-origin fonts with this header. The signed address is what grants access.
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', `private, max-age=${PRINT_LINK_SECONDS}`);
  } else {
    // Content-addressed, so it never changes; private: only this browser keeps a copy.
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
  }
  return c.body(new Uint8Array(asset.content));
}

/** A clip's site icon or main picture: an archived file, so sent sandboxed; pictures only. */
export function sendPicture(c: Context, asset: { content: Buffer; mime: string } | null, cache = 'private, max-age=31536000, immutable') {
  if (!asset || !/^image\//.test(asset.mime) || !SAFE_TYPES.test(asset.mime)) return c.notFound();
  c.header('Content-Type', asset.mime);
  c.header('Content-Security-Policy', FILE_SANDBOX);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Cache-Control', cache);
  return c.body(new Uint8Array(asset.content));
}

/**
 * The saved page's policy. Never scripts and same-origin together. Viewing: same-origin, no
 * scripts. Export (`printScript`, the hash of our one script): that script, no origin.
 */
export function savedPagePolicy(printScript?: string): string {
  return [
    `sandbox allow-popups allow-popups-to-escape-sandbox${printScript ? ' allow-scripts allow-modals' : ' allow-same-origin'}`,
    "default-src 'none'",
    ...(printScript ? [`script-src ${printScript}`] : []),
    // Only what was archived: nothing is loaded from the original site, so the page shows
    // exactly what was saved, and viewing it doesn't tell other sites anything.
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline' data:",
    "font-src 'self' data:",
    "media-src 'self' data:",
    "frame-ancestors 'self'",
  ].join('; ');
}
