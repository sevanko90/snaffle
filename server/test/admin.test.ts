// The Admin page. Run: npm test -w server

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser, createSession } = await import('../src/auth/users.ts');
const { createApp } = await import('../src/app.ts');

after(() => rmSync(dataDir, { recursive: true, force: true }));

test('admin page: the running version and a link to the repository', async () => {
  const admin = await createUser('boss', 'a long enough password');
  const res = await createApp().request('http://localhost/admin', { headers: { Cookie: `snaffle_session=${createSession(admin.id)}` } });
  assert.equal(res.status, 200);
  const html = await res.text();
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.ok(html.includes(`Snaffle server ${version}`));
  assert.match(html, /href="https:\/\/github\.com\/sevanko90\/snaffle"/);
});
