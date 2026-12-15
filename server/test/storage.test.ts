// Storage (#13): items by the space deleting them frees, files shared between clips counted
// only when every clip using them goes. Run: npm test -w server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser, createSession } = await import('../src/auth/users.ts');
const { runAs, udb } = await import('../src/userdata.ts');
const { createClip, createNote, getItem, setItemDates } = await import('../src/store/items.ts');
const { assetPath } = await import('../src/store/assets.ts');
const { storageRows, storageFreedBy } = await import('../src/store/storage.ts');
const { createApp } = await import('../src/app.ts');

const app = createApp();
let owner = 0;
let cookie = '';
// Random bytes don't compress, so each file's size on disk is known to within its encryption.
const shared = randomBytes(40_000);
const ownA = randomBytes(200_000);
const ownB = randomBytes(90_000);
let ids = { a: 0, b: 0, note: 0, bookmark: 0 };

const asset = (ref: string, content: Buffer) => ({ ref, url: `https://example.com/${ref}.png`, mime: 'image/png', content });
const assetIdsOf = (item: number) =>
  (udb().prepare('SELECT asset_id FROM item_assets WHERE item_id = ?').all(item) as { asset_id: string }[]).map((r) => r.asset_id);
const diskSize = (assetId: string) => statSync(assetPath(assetId)).size;

before(async () => {
  owner = (await createUser('storer', 'a long enough password')).id;
  cookie = `snaffle_session=${createSession(owner)}`;
  ids = runAs(owner, () => {
    const a = createClip({
      url: 'https://example.com/a',
      title: 'Big page',
      html: '<img src="snaffle-asset:s"><img src="snaffle-asset:a">',
      assets: [asset('s', shared), asset('a', ownA)],
    });
    const b = createClip({
      url: 'https://example.com/b',
      title: 'Small page',
      html: '<img src="snaffle-asset:s"><img src="snaffle-asset:b">',
      assets: [asset('s', shared), asset('b', ownB)],
    });
    const note = createNote({ title: 'Old note', note: 'Plain words' });
    setItemDates(note, 1_600_000_000, null);
    const bookmark = createClip({ url: 'https://example.com/c', title: 'Just an address' });
    return { a, b, note, bookmark };
  });
});
after(() => rmSync(dataDir, { recursive: true, force: true }));

const get = (path: string) => app.request(`http://localhost${path}`, { headers: { Cookie: cookie } });
const post = (path: string, body: [string, string][]) =>
  app.request(`http://localhost${path}`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'http://localhost', Host: 'localhost', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });

test('an item frees its page and only the files no other item uses', () => {
  runAs(owner, () => {
    const rows = storageRows('largest');
    const a = rows.find((r) => r.id === ids.a)!;
    const b = rows.find((r) => r.id === ids.b)!;
    const [sharedId] = assetIdsOf(ids.a).filter((x) => assetIdsOf(ids.b).includes(x));
    assert.ok(sharedId, 'the two clips share a file');
    assert.equal(a.size - a.frees, diskSize(sharedId), 'size counts the shared file, frees does not');
    assert.equal(b.size - b.frees, diskSize(sharedId));
    assert.ok(a.frees > ownA.length && a.frees < ownA.length + 5_000, 'measured on disk, page included');
    // Largest first: by what deleting frees.
    assert.deepEqual(rows.slice(0, 2).map((r) => r.id), [ids.a, ids.b]);
    assert.equal(rows.find((r) => r.id === ids.bookmark)!.frees, 0);
  });
});

test('oldest first sorts by saved date', () => {
  runAs(owner, () => assert.equal(storageRows('oldest')[0].id, ids.note));
});

test('deleting several together frees the files they share between them', () => {
  runAs(owner, () => {
    const rows = storageRows('largest');
    const a = rows.find((r) => r.id === ids.a)!;
    const b = rows.find((r) => r.id === ids.b)!;
    assert.equal(storageFreedBy([ids.a]), a.frees);
    assert.equal(storageFreedBy([ids.a, ids.b]), a.frees + b.frees + (a.size - a.frees));
    assert.equal(storageFreedBy([]), 0);
  });
});

test('the Storage page lists items, sorts, and the Tools menu leads to it', async () => {
  const res = await get('/storage');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<h1>Storage<\/h1>/);
  assert.ok(html.indexOf('Big page') < html.indexOf('Small page'));
  assert.match(html, /used by 4 clips and notes/);
  assert.match(html, /href="\/storage"[^>]*aria-current="page"/, 'Tools menu marks Storage');
  assert.match(html, /<summary class="current">/);
  const oldest = await (await get('/storage?sort=oldest')).text();
  assert.ok(oldest.indexOf('Old note') < oldest.indexOf('Big page'));
});

test('/storage/frees answers for the ticked items', async () => {
  const res = await get(`/storage/frees?ids=${ids.a}&ids=${ids.b}&ids=nonsense`);
  const body = (await res.json()) as { bytes: number; label: string };
  assert.equal(body.bytes, runAs(owner, () => storageFreedBy([ids.a, ids.b])));
  assert.match(body.label, /KB$/);
});

test('deleting from Storage says what was freed, and deletes the files', async () => {
  const freed = runAs(owner, () => storageFreedBy([ids.a]));
  const files = runAs(owner, () => assetIdsOf(ids.a).map(assetPath));
  const res = await post('/items/bulk', [['ids', String(ids.a)], ['action', 'delete'], ['back', '/storage?sort=oldest']]);
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get('Location')!, 'http://localhost');
  assert.equal(to.pathname, '/storage');
  assert.equal(to.searchParams.get('sort'), 'oldest');
  assert.equal(to.searchParams.get('freed'), String(freed));
  assert.match(await (await get(to.pathname + to.search)).text(), /Deleted 1 item, \d+ KB freed\./);
  runAs(owner, () => {
    assert.equal(getItem(ids.a), undefined);
    const left = files.filter((f) => statSync(f, { throwIfNoEntry: false }));
    assert.equal(left.length, 1, 'only the file the other clip shares is kept');
  });
});

test('the library delete still goes back to the library unchanged', async () => {
  const res = await post('/items/bulk', [['ids', String(ids.bookmark)], ['action', 'delete'], ['back', '/?q=x']]);
  assert.equal(res.headers.get('Location'), '/?q=x');
});
