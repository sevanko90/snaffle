import { createHash } from 'node:crypto';
import fs from 'node:fs';

// The website's few static files, loaded once at startup. Pages link to them with a fingerprint
// of their content (?v=…), so browsers can cache them for good yet always fetch a changed file
// straight after an upgrade.

const staticDir = new URL('../static/', import.meta.url);

const read = (name: string) => fs.readFileSync(new URL(name, staticDir), 'utf8');
const CSS = 'text/css; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';

export const STATIC: Record<string, { body: string; type: string; hash: string }> = Object.fromEntries(
  Object.entries({
    'app.css': { body: read('app.css'), type: CSS },
    'app.js': { body: read('app.js'), type: JS },
    'early.js': { body: read('early.js'), type: JS },
    'snaffle.css': { body: read('snaffle.css'), type: CSS },
    'print.css': { body: read('print.css'), type: CSS },
    'icon.svg': { body: read('icon.svg'), type: 'image/svg+xml' },
    // The formatted note editor (built from web/ by esbuild: npm run build:editor).
    'editor.js': { body: read('editor.js'), type: JS },
    'editor.css': { body: read('editor.css'), type: CSS },
    // Copied from the htmx.org package by npm run build:static (so the image needs no node_modules for it).
    'htmx.min.js': { body: read('htmx.min.js'), type: JS },
  }).map(([name, f]) => [name, { ...f, hash: createHash('sha256').update(f.body).digest('hex').slice(0, 10) }]),
);

/** The address of a static file, with its content fingerprint. */
export function staticUrl(name: string): string {
  const file = STATIC[name];
  if (!file) throw new Error(`Unknown static file: ${name}`);
  return `/static/${name}?v=${file.hash}`;
}
