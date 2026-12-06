import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { deflateSync } from 'node:zlib';
import { FIXTURES_DIR } from './env.ts';

// --- generated files: images and a font, so the repo holds no binary fixtures ----------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** An RGB PNG. `noise` fills it with random pixels stored uncompressed, so its size is predictable. */
function png(width: number, height: number, rgb: [number, number, number], noise = false): Buffer {
  const row = 1 + width * 3;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * row + 1 + x * 3;
      if (noise) raw.writeUIntBE(Math.floor(Math.random() * 0xffffff), o, 3);
      else raw.set(rgb, o);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: noise ? 0 : 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
/** A PNG from a pixel function (RGBA when `alpha`), stored uncompressed: as big as a site's
 * photo saved as PNG, or (level 9) as small as PNG makes a sharp graphic. */
function pixelPng(width: number, height: number, pixel: (x: number, y: number) => number[], alpha: boolean, level: number): Buffer {
  const channels = alpha ? 4 : 3;
  const row = 1 + width * channels;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixel(x, y).slice(0, channels), y * row + 1 + x * channels);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, alpha ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
/** The PNG as a one-frame animated PNG: acTL and fcTL chunks before its image data. */
function oneFrameApng(png: Buffer, side: number): Buffer {
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(1, 0); // frames
  const fctl = Buffer.alloc(26);
  fctl.writeUInt32BE(0, 0); // sequence number
  fctl.writeUInt32BE(side, 4);
  fctl.writeUInt32BE(side, 8);
  fctl.writeUInt16BE(1, 20); // delay 1/1 s
  fctl.writeUInt16BE(1, 22);
  const head = 8 + 12 + 13; // signature and IHDR
  return Buffer.concat([png.subarray(0, head), chunk('acTL', actl), chunk('fcTL', fctl), png.subarray(head)]);
}
const hex = (s: string | null, fallback: string) => {
  const h = /^[0-9a-f]{6}$/i.test(s ?? '') ? s! : fallback;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
/** A real font file for @font-face tests: one installed in the test image. */
const SYSTEM_FONTS = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'];
const systemFont = SYSTEM_FONTS.find((f) => existsSync(f));

/**
 * Generated files, under /gen/:
 *   /gen/<name>.png?color=ff0000&size=40     a plain square (the name only makes the address unique)
 *   /gen/<name>.png?kb=1200[&apng=1]          random pixels, about that many KB (apng=1: as a one-frame
 *                                              animated PNG, which the extension never re-encodes)
 *   /gen/<name>.png?photo=400[&alpha=1]       a photo-like picture (smooth shading), saved as a large PNG
 *                                              (with a transparent corner when alpha=1)
 *   /gen/<name>.png?graphic=800               a sharp black and white pattern (like text), well compressed
 *   /gen/<name>.ttf                           a real font (the name only makes the address unique)
 */
function generated(url: URL): { type: string; body: Buffer } | null {
  if (!url.pathname.startsWith('/gen/')) return null;
  if (url.pathname.endsWith('.png')) {
    const photo = Number(url.searchParams.get('photo'));
    if (photo > 0) {
      const alpha = url.searchParams.has('alpha');
      const shade = (x: number, y: number) => {
        const r = 120 + 100 * Math.sin(x / 37) * Math.cos(y / 53);
        return [r, 90 + (60 * x) / photo, 160 - (80 * y) / photo, alpha && x < photo / 4 && y < photo / 4 ? 0 : 255].map((v) => Math.max(0, Math.min(255, Math.round(v))));
      };
      return { type: 'image/png', body: pixelPng(photo, photo, shade, alpha, 0) };
    }
    const graphic = Number(url.searchParams.get('graphic'));
    if (graphic > 0) {
      // Fixed pseudo-random 2 px blocks, so every request is the same file.
      const bit = (x: number, y: number) => ((Math.imul((x >> 1) * 73856093 ^ (y >> 1) * 19349663, 2654435761) >>> 16) & 1) * 255;
      return { type: 'image/png', body: pixelPng(graphic, graphic, (x, y) => [bit(x, y), bit(x, y), bit(x, y)], false, 9) };
    }
    const kb = Number(url.searchParams.get('kb'));
    if (kb > 0) {
      const side = Math.max(1, Math.round(Math.sqrt((kb * 1024) / 3)));
      const body = png(side, side, [0, 0, 0], true);
      return { type: 'image/png', body: url.searchParams.has('apng') ? oneFrameApng(body, side) : body };
    }
    const size = Number(url.searchParams.get('size')) || 40;
    return { type: 'image/png', body: png(size, size, hex(url.searchParams.get('color'), '6b3a6e')) };
  }
  if (url.pathname.endsWith('.ttf') && systemFont) {
    return { type: 'font/ttf', body: readFileSync(systemFont) };
  }
  return null;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

/**
 * Serves e2e/fixtures. The same files on two ports stand in for a site and its CDN (another
 * origin). The CDN sends CORS headers, as font and image CDNs do. `?delay=<ms>` slows a file down.
 */
/** How many times each path was requested, and how many of those were sent in full (both ports),
 * for "was this downloaded?" checks. */
const requests = new Map<string, number>();
const completed = new Map<string, number>();
const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

export function serveFixtures(port: number, { cors = false } = {}): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    // GET /__requests?path=/gen/big-14.png  ->  {"requested": 2, "completed": 1}
    if (url.pathname === '/__requests') {
      const path = url.searchParams.get('path') ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ requested: requests.get(path) ?? 0, completed: completed.get(path) ?? 0 }));
      return;
    }
    bump(requests, url.pathname);
    const made = generated(url);
    if (made) {
      const headers: Record<string, string> = { 'Content-Type': made.type, 'Content-Length': String(made.body.length), 'Cache-Control': 'no-store' };
      if (cors) headers['Access-Control-Allow-Origin'] = '*';
      const delay = Number(url.searchParams.get('delay'));
      setTimeout(() => {
        res.writeHead(200, headers);
        // Big files go out in pieces, so a download the client gives up on shows as incomplete.
        let at = 0;
        const step = () => {
          if (res.destroyed) return;
          if (at >= made.body.length) {
            res.end(() => bump(completed, url.pathname));
            return;
          }
          res.write(made.body.subarray(at, (at += 64 * 1024)));
          setTimeout(step, made.body.length > 256 * 1024 ? 5 : 0);
        };
        step();
      }, delay > 0 ? delay : 0);
      return;
    }
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(FIXTURES_DIR, path);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!file.startsWith(FIXTURES_DIR) || !existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
    const headers: Record<string, string> = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (cors) headers['Access-Control-Allow-Origin'] = '*';
    const send = () => {
      res.writeHead(200, headers);
      createReadStream(file).pipe(res);
    };
    const delay = Number(url.searchParams.get('delay'));
    if (delay > 0) setTimeout(send, delay);
    else send();
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
