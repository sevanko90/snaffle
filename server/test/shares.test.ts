// Sharing by link (store/shares.ts, routes/share.tsx), against a throwaway data folder.
// Run: npm test -w server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser, createSession, setDisabled } = await import('../src/auth/users.ts');
const { db: accounts } = await import('../src/db.ts');
const { runAs, udb } = await import('../src/userdata.ts');
const { createFolder, deleteFolder, listFolders } = await import('../src/store/folders.ts');
const { createClip, createNote, deleteItems, updateItem } = await import('../src/store/items.ts');
const { saveAsset } = await import('../src/store/assets.ts');
const shares = await import('../src/store/shares.ts');
const { createApp } = await import('../src/app.ts');

const app = createApp();
let owner = 0;
let other = 0;
let cookie = '';
before(async () => {
  owner = (await createUser('sharer', 'a long enough password')).id;
  other = (await createUser('someone', 'a long enough password')).id;
  cookie = `snaffle_session=${createSession(owner)}`;
});
after(() => rmSync(dataDir, { recursive: true, force: true }));

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A folder with a clip (own note, saved page, a picture) and a note, plus a clip outside it. */
function library() {
  return runAs(owner, () => {
    const folder = createFolder(`For the plumber ${Math.random()}`);
    const clip = createClip({
      url: 'https://example.com/taps',
      title: 'Taps',
      note: 'PRIVATE owner note',
      folderIds: [folder.id],
      html: '<html><head></head><body><img src="snaffle-asset:a1">Tap page</body></html>',
      assets: [{ ref: 'a1', url: 'https://example.com/tap.png', mime: 'image/png', content: PNG }],
      icon: 'snaffle-asset:a1',
      text: 'Tap page',
    });
    const outside = createClip({ url: 'https://example.com/secret', title: 'Secret', folderIds: [], html: '<p>secret</p>' });
    const note = createNote({ title: 'Measurements', note: 'Sink is 60 cm', folderIds: [folder.id] });
    const clipAsset = (udb().prepare('SELECT asset_id FROM item_assets WHERE item_id = ?').get(clip) as { asset_id: string }).asset_id;
    return { folder, clip, outside, note, clipAsset };
  });
}

const get = (path: string, headers: Record<string, string> = {}) => app.request(`http://localhost${path}`, { headers });
const post = (path: string, body: Record<string, string>) =>
  app.request(`http://localhost${path}`, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'http://localhost', Host: 'localhost', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });

test('a folder share shows only what is in the folder, and never a clip’s own note', async () => {
  const lib = library();
  const share = runAs(owner, () => shares.createShare({ folderId: lib.folder.id }, { title: 'Bathroom', message: 'Have a look' }));
  const res = await get(`/s/${share.token}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Bathroom/);
  assert.match(html, /Shared by <strong>sharer<\/strong>/);
  assert.match(html, /Taps/);
  assert.match(html, /Measurements/);
  assert.doesNotMatch(html, /Secret/);
  assert.doesNotMatch(html, /PRIVATE owner note/);

  // An item outside the share isn't reachable through it, by page, file or pane.
  assert.equal((await get(`/s/${share.token}/items/${lib.outside}/page`)).status, 404);
  const pane = await (await get(`/s/${share.token}?item=${lib.outside}`)).text();
  assert.doesNotMatch(pane, /secret/i);

  // The clip's saved page and its file load through the share, sandboxed.
  const page = await get(`/s/${share.token}/items/${lib.clip}/page`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /^sandbox allow-popups allow-popups-to-escape-sandbox allow-same-origin;/);
  const file = await get(`/s/${share.token}/items/${lib.clip}/asset/${lib.clipAsset}`);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('content-security-policy') ?? '', /^sandbox/);
  assert.equal((await get(`/s/${share.token}/items/${lib.clip}/icon`)).status, 200);
  // The same file, asked for through an item that doesn't have it: refused.
  assert.equal((await get(`/s/${share.token}/items/${lib.note}/asset/${lib.clipAsset}`)).status, 404);

  // Live: taking the clip out of the folder takes it off the link.
  runAs(owner, () => udb().prepare('DELETE FROM item_folders WHERE item_id = ?').run(lib.clip));
  assert.equal((await get(`/s/${share.token}/items/${lib.clip}/page`)).status, 404);
  assert.doesNotMatch(await (await get(`/s/${share.token}`)).text(), /Taps/);
});

test('a note’s files are shared only once its saved text names them', async () => {
  const lib = library();
  const { picture, share } = runAs(owner, () => {
    const picture = saveAsset(PNG, 'image/png');
    // Linked while editing, but not yet saved in the text.
    udb().prepare('INSERT INTO item_assets (item_id, asset_id, url) VALUES (?, ?, ?)').run(lib.note, picture, `asset/${picture}`);
    return { picture, share: shares.createShare({ itemId: lib.note }) };
  });
  assert.equal((await get(`/s/${share.token}/items/${lib.note}/asset/${picture}`)).status, 404);
  runAs(owner, () => updateItem(lib.note, { title: 'Measurements', note: `Sink ![](asset/${picture})` }));
  assert.equal((await get(`/s/${share.token}/items/${lib.note}/asset/${picture}`)).status, 200);
});

test('one live share per folder; stopping it ends the link for good', async () => {
  const lib = library();
  const first = runAs(owner, () => shares.createShare({ folderId: lib.folder.id }));
  const again = runAs(owner, () => shares.createShare({ folderId: lib.folder.id }));
  assert.equal(again.id, first.id);
  assert.ok(runAs(owner, () => listFolders()).find((f) => f.id === lib.folder.id)?.shared);

  runAs(owner, () => shares.revokeShare(first.id));
  const ended = await get(`/s/${first.token}`);
  assert.equal(ended.status, 404);
  const html = await ended.text();
  assert.match(html, /This link has ended/);
  assert.doesNotMatch(html, /plumber|Taps/);
  assert.equal((await get(`/s/${first.token}/items/${lib.clip}/asset/${lib.clipAsset}`)).status, 404);
  assert.ok(!runAs(owner, () => listFolders()).find((f) => f.id === lib.folder.id)?.shared);

  const fresh = runAs(owner, () => shares.createShare({ folderId: lib.folder.id }));
  assert.notEqual(fresh.token, first.token);
  assert.equal((await get(`/s/${first.token}`)).status, 404);
  assert.equal((await get(`/s/${fresh.token}`)).status, 200);
});

test('expired links, deleted folders and items, and disabled owners end the link', async () => {
  const lib = library();
  const expired = runAs(owner, () => shares.createShare({ itemId: lib.clip }, { expiresAt: Math.floor(Date.now() / 1000) - 1 }));
  assert.equal((await get(`/s/${expired.token}`)).status, 404);

  const ofFolder = runAs(owner, () => shares.createShare({ folderId: lib.folder.id }));
  runAs(owner, () => deleteFolder(lib.folder.id));
  assert.equal((await get(`/s/${ofFolder.token}`)).status, 404);
  const left = accounts.prepare('SELECT count(*) AS n FROM share_links WHERE user_id = ? AND share_id = ?').get(owner, ofFolder.id) as { n: number };
  assert.equal(left.n, 0, 'the link row is cleaned up');

  const ofNote = runAs(owner, () => shares.createShare({ itemId: lib.note }));
  runAs(owner, () => deleteItems([lib.note]));
  assert.equal((await get(`/s/${ofNote.token}`)).status, 404);

  const ofClip = runAs(owner, () => shares.createShare({ itemId: lib.outside }));
  setDisabled(owner, true);
  try {
    assert.equal((await get(`/s/${ofClip.token}`)).status, 404);
  } finally {
    setDisabled(owner, false);
    cookie = `snaffle_session=${createSession(owner)}`; // disabling ends sessions
  }
  assert.equal((await get(`/s/${ofClip.token}`)).status, 200);
});

test('a link only reads its own owner’s data', async () => {
  const lib = library();
  const share = runAs(owner, () => shares.createShare({ itemId: lib.clip }));
  // The other user has an item with the same id range; asking for it through this link fails.
  const theirs = runAs(other, () => createNote({ title: 'Their note', note: 'not yours' }));
  const res = await (await get(`/s/${share.token}?item=${theirs}`)).text();
  assert.doesNotMatch(res, /Their note|not yours/);
  assert.equal((await get('/s/not-a-real-token-but-long-enough')).status, 404);
});

test('the owner makes, lists and stops links from the website', async () => {
  const lib = library();
  const made = await post('/shares', { folder: String(lib.folder.id), title: 'Kitchen', expires: '7' });
  assert.equal(made.status, 302);
  const live = runAs(owner, () => shares.liveShareOf({ folderId: lib.folder.id }));
  assert.ok(live);
  assert.equal(live.title, 'Kitchen');
  assert.ok(live.expires_at && live.expires_at > Date.now() / 1000 + 6 * 86400);

  const list = await (await get('/shares', { Cookie: cookie })).text();
  assert.match(list, new RegExp(`/s/${live.token}`));

  assert.equal((await post(`/shares/${live.id}/revoke`, {})).status, 302);
  assert.equal((await get(`/s/${live.token}`)).status, 404);
  // Without a session, the owner's pages aren't there.
  assert.equal((await get('/shares')).status, 302);
});
