import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { config } from './config.ts';
import { log, VERSION } from './log.ts';
import { KEY_PLACEHOLDER, keyWasPlaceholder } from './crypto.ts';

// Started instead of the normal server when data exists but ENCRYPTION_KEY isn't set. Every
// request gets an explanation; nothing is read or changed until the key is provided.

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Snaffle is locked</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:0 1rem;color:#1f2328}
code{background:#f1efe9;padding:0 .3em;border-radius:4px}</style></head>
<body><h1>Snaffle is locked</h1>
<p>This server's data is encrypted, and the server was started without its encryption key%REASON%.</p>
<p>Set the <code>ENCRYPTION_KEY</code> environment variable to the key shown when you set up this server
(it should be in your password manager), then restart the server. Nothing has been lost or changed.</p>
<p>If you never finished setting up this server and want to start again, delete its data volume instead.</p>
</body></html>`;

export function startLockedServer() {
  const app = new Hono();
  app.get('/healthz', (c) => c.text('locked')); // 200, so the host doesn't restart it in a loop
  app.all('/api/*', (c) =>
    c.json({ error: 'The server is locked: its ENCRYPTION_KEY setting is missing. See the website for details.' }, 503),
  );
  const reason = keyWasPlaceholder ? ` (<code>ENCRYPTION_KEY</code> is still the placeholder <code>${KEY_PLACEHOLDER}</code>)` : '';
  app.all('*', (c) => c.html(PAGE.replace('%REASON%', reason), 503));
  serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
    console.log('');
    const why = keyWasPlaceholder ? `is still the placeholder ${KEY_PLACEHOLDER}` : 'is not set';
    log.warn(`Snaffle ${VERSION} is LOCKED (port ${info.port}): data exists in ${config.dataDir} but ENCRYPTION_KEY ${why}.`);
    console.log('  Set ENCRYPTION_KEY to the key shown during setup, then restart. Nothing has been changed.');
    console.log('');
  });
}
