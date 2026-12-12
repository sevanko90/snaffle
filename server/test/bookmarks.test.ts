// Bookmarks: clips of only the address (#11, #12), from New note and the extension's API.
// Run: npm test -w server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser, createSession, createApiToken } = await import('../src/auth/users.ts');
const { runAs } = await import('../src/userdata.ts');
const { createFolder } = await import('../src/store/folders.ts');
const { getItem, isBookmark, searchItems, itemFolders } = await import('../src/store/items.ts');
const { createApp } = await import('../src/app.ts');

const app = createApp();
let owner = 0;
let cookie = '';
let token = '';
before(async () => {
  owner = (await createUser('bookmarker', 'a long enough password')).id;
  cookie = `snaffle_session=${createSession(owner)}`;
  token = createApiToken(owner, 'tests');
});
after(() => rmSync(dataDir, { recursive: true, force: true }));

const post = (path: string, body: [string, string][]) =>
  app.request(`http://localhost${path}`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'http://localhost', Host: 'localhost', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
const page = (path: string) => app.request(`http://localhost${path}`, { headers: { Cookie: cookie } });
const idOf = (res: Response) => Number(res.headers.get('Location')!.split('/').pop());

test('New note with a web address saves a bookmark, titled after the site when the title is empty', async () => {
  const folder = runAs(owner, () => createFolder('Garden'));
  const res = await post('/notes', [
    ['title', ''],
    ['url', 'https://www.example.com/roses?utm_source=x#top'],
    ['note', 'Pruning *guide*'],
    ['folders', String(folder.id)],
  ]);
  assert.equal(res.status, 302);
  const id = idOf(res);
  runAs(owner, () => {
    const item = getItem(id)!;
    assert.equal(item.kind, 'clip');
    assert.equal(item.url, 'https://www.example.com/roses');
    assert.equal(item.title, 'example.com');
    assert.equal(item.note, 'Pruning *guide*');
    assert.equal(item.page_file, null);
    assert.ok(isBookmark(item));
    assert.deepEqual(itemFolders(id).map((f) => f.id), [folder.id]);
    assert.equal(searchItems({ query: 'roses' }).items[0]?.bookmark, 1);
  });
  const html = await (await page(`/items/${id}`)).text();
  assert.match(html, /A bookmark: only the address was saved/);
  assert.match(html, /Bookmarked /);
  const list = await (await page('/')).text();
  assert.match(list, /class="badge muted-badge item-kind"[^>]*>Bookmark</);
});

test('New note keeps its title, and refuses addresses that are not http(s)', async () => {
  const kept = await post('/notes', [['title', 'Roses'], ['url', 'http://example.org/']]);
  runAs(owner, () => assert.equal(getItem(idOf(kept))!.title, 'Roses'));

  for (const url of ['javascript:alert(1)', 'ftp://example.org/', 'not an address']) {
    const res = await post('/notes', [['title', 'Bad'], ['url', url]]);
    assert.equal(res.status, 400, url);
    assert.match(await res.text(), /must start with http:\/\/ or https:\/\//);
  }
});

test('New note without an address is still a note, and still needs a title', async () => {
  const res = await post('/notes', [['title', 'Plain'], ['url', '  ']]);
  runAs(owner, () => assert.equal(getItem(idOf(res))!.kind, 'note'));
  assert.equal((await post('/notes', [['title', '']])).status, 400);
});

test('the extension saves a bookmark by sending no page', async () => {
  const form = new FormData();
  form.append('meta', JSON.stringify({ url: 'https://example.net/a', title: 'A page', note: 'Later', folderIds: [] }));
  const res = await app.request('http://localhost/api/clips', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  assert.equal(res.status, 201);
  const { id } = (await res.json()) as { id: number };
  runAs(owner, () => assert.ok(isBookmark(getItem(id)!)));
});
