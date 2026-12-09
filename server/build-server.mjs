// Bundles the server (src/index.ts, src/cli.ts) into dist/ with esbuild: only the code it uses,
// from its own source and its dependencies, so the image needs no node_modules except the
// encrypted-SQLite module (compiled C, loaded at run time). Type-checking is tsc's job (npm run build).
import { build } from 'esbuild';
import { readFileSync, rmSync } from 'node:fs';

// pdf.js only reads text here: it never draws, so it needs no canvas. Without this it looks for
// the @napi-rs/canvas package (27 MB, left out) as it loads and warns in the log that drawing may
// break. Fails the build if pdf.js changes, so the patch is never silently lost.
const pdfjsTextOnly = {
  name: 'pdfjs-text-only',
  setup(b) {
    b.onLoad({ filter: /pdfjs-dist[\\/]legacy[\\/]build[\\/]pdf\.mjs$/ }, (args) => {
      let code = readFileSync(args.path, 'utf8');
      for (const [from, to] of [
        ['canvas = require("@napi-rs/canvas");', 'canvas = null;'],
        ['warn("Cannot polyfill `DOMMatrix`, rendering may be broken.");', ''],
        ['warn("Cannot polyfill `Path2D`, rendering may be broken.");', ''],
      ]) {
        if (!code.includes(from)) throw new Error(`pdf.js changed: "${from}" not found (build-server.mjs)`);
        code = code.replace(from, to);
      }
      return { contents: code, loader: 'js' };
    });
  },
};

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/index.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  // Dynamic imports (the locked server, pdf.js's worker code) stay separate files, loaded when used.
  splitting: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['better-sqlite3-multiple-ciphers'],
  // CommonJS dependencies call require() for Node's own modules; ES modules have no require.
  banner: { js: "import { createRequire as __snaffleCreateRequire } from 'node:module'; const require = __snaffleCreateRequire(import.meta.url);" },
  legalComments: 'eof',
  logLevel: 'warning',
  metafile: true,
  plugins: [pdfjsTextOnly],
}).then(({ metafile }) => {
  const outputs = Object.entries(metafile.outputs).filter(([f]) => f.endsWith('.js'));
  const total = outputs.reduce((n, [, o]) => n + o.bytes, 0);
  console.log(`dist: ${outputs.length} files, ${(total / 1048576).toFixed(1)} MB`);
});
