// First-run setup: one form for the setup code and the admin account. Run: npm test -w server

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'REPLACE_ME'; // as in deploy/.env.example: the server creates a key

const { config } = await import('../src/config.ts');
const { userCount } = await import('../src/auth/users.ts');
const { prepareSetup } = await import('../src/auth/setup.ts');
const { clearFailures } = await import('../src/auth/throttle.ts');
const { createApp } = await import('../src/app.ts');

after(() => rmSync(dataDir, { recursive: true, force: true }));

const app = createApp();
const code = prepareSetup()!;
const wrong = code.replace(/\d/g, (d) => String((Number(d) + 1) % 10));
const password = 'a long enough password';
const get = (path: string, cookie = '') => app.request(`http://localhost${path}`, { headers: { Cookie: cookie } });
const setUp = (fields: Record<string, string>) =>
  app.request('http://localhost/setup', {
    method: 'POST',
    headers: { Origin: 'http://localhost', Host: 'localhost' },
    body: new URLSearchParams({ code, username: 'boss', password, password2: password, ...fields }),
  });

test('the setup page asks for everything at once, and never shows the key', async () => {
  const res = await get('/setup');
  assert.equal(res.status, 200);
  const html = await res.text();
  for (const name of ['code', 'username', 'password', 'password2']) assert.ok(html.includes(`name="${name}"`), name);
  assert.ok(!html.includes(config.encryptionKey));
  assert.equal((await get('/setup/key')).headers.get('location'), '/setup');
});

test('a mistake creates nothing, keeps what was typed and never shows the key', async () => {
  for (const [fields, status] of [
    [{ code: wrong }, 401],
    [{ code: '' }, 401],
    [{ password2: 'something else' }, 400],
    [{ password: 'short', password2: 'short' }, 400],
  ] as const) {
    const res = await setUp(fields);
    assert.equal(res.status, status);
    const html = await res.text();
    assert.ok(html.includes('value="boss"'));
    assert.ok(!html.includes(config.encryptionKey));
    assert.ok(!html.includes(password));
  }
  assert.equal(userCount(), 0);
  assert.ok(!existsSync(join(dataDir, 'users.db')));
});

test('restore needs the setup code', async () => {
  const restore = (header: string) =>
    app.request('http://localhost/setup/restore', {
      method: 'PUT',
      headers: { 'X-Setup-Code': header, 'Content-Type': 'application/gzip' }, // as app.js sends it
      body: 'x',
    });
  assert.equal((await restore('')).status, 401);
  assert.equal((await restore(wrong)).status, 401);
  assert.equal((await restore(code)).status, 400); // past the code: this server created its own key
});

test('after 8 wrong codes even the right one is refused for a while', async () => {
  for (let i = 0; i < 8; i++) await setUp({ code: wrong });
  assert.equal((await setUp({})).status, 429);
  assert.equal(userCount(), 0);
  clearFailures('setup', 'setup:unknown');
});

test('the right code creates the admin, signs in, then shows the key', async () => {
  const res = await setUp({});
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/setup/key');
  const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
  assert.ok((await (await get('/setup/key', cookie)).text()).includes(config.encryptionKey));
  assert.equal((await get('/admin', cookie)).status, 200);

  // Setup is over, and the key is only for the signed-in admin.
  assert.equal((await get('/setup')).headers.get('location'), '/login');
  assert.match((await get('/setup/key')).headers.get('location')!, /^\/login/);
  assert.equal((await setUp({ username: 'second' })).headers.get('location'), '/login');
  assert.equal(userCount(), 1);
});
