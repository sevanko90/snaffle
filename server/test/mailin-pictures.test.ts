// Email in's pictures from the web (mailin/pictures.ts): when they're fetched, and the guards.
// Run: npm test -w server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simpleParser } from 'mailparser';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser } = await import('../src/auth/users.ts');
const { runAs, udb } = await import('../src/userdata.ts');
const { getItem } = await import('../src/store/items.ts');
const { sentTo, remotePictures, saveMail } = await import('../src/mailin/message.ts');
const { picturesAddress } = await import('../src/mailin/settings.ts');
const { fetchPictures, isPublicAddress, webAddress, MAX_PICTURES } = await import('../src/mailin/pictures.ts');

/** A PNG header of the given size: enough for the type and size checks. */
function png(width: number, height: number, bytes = 64) {
  const b = Buffer.alloc(bytes);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

let owner = 0;
let base = '';
let port = 0;
const seen: http.IncomingMessage[] = [];
const server = http.createServer((req, res) => {
  seen.push(req);
  const path = req.url ?? '';
  if (path === '/slow') return; // never answers
  if (path === '/loop') return void res.writeHead(302, { Location: '/loop' }).end();
  if (path === '/moved') return void res.writeHead(302, { Location: '/logo.png' }).end();
  if (path === '/inside') return void res.writeHead(302, { Location: `http://10.0.0.1:${port}/logo.png` }).end();
  if (path === '/file') return void res.writeHead(302, { Location: 'file:///etc/passwd' }).end();
  if (path === '/missing') return void res.writeHead(404).end();
  if (path === '/svg') return void res.writeHead(200, { 'Content-Type': 'image/png' }).end('<svg xmlns="http://www.w3.org/2000/svg"/>');
  if (path === '/pixel') return void res.end(png(1, 1));
  if (path === '/big') {
    res.write(png(100, 100, 3000)); // no Content-Length: found out as it arrives
    return void res.end(Buffer.alloc(3000));
  }
  res.end(png(120, 40, 1000));
});

before(async () => {
  owner = (await createUser('picturer', 'a long enough password')).id;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Lets the test server through, and nothing else. */
const local = { anyPort: true, isAllowed: (ip: string) => ip === '127.0.0.1' };
const one = async (url: string, o: object = local) => (await fetchPictures([url], o)).get(url);

test('+p or -p before the @ asks for pictures', () => {
  const to = (a: string, ...headers: string[]) => sentTo(a, headers);
  assert.equal(to('snaffle@example.org', 'snaffle@example.org'), 'plain');
  assert.equal(to('snaffle@example.org', 'Snaffle+P@example.org'), 'pictures');
  assert.equal(to('snaffle@example.org', 'snaffle-p@example.org'), 'pictures');
  assert.equal(to('me+snaffle-abc@example.org', 'me+snaffle-abc+p@example.org'), 'pictures');
  assert.equal(to('me+snaffle-abc@example.org', 'me+snaffle-abc-p@example.org'), 'pictures');
  assert.equal(to('snaffle@example.org', 'snaffle@example.org', 'snaffle+p@example.org'), 'pictures');
  assert.equal(to('snaffle@example.org', 'snaffle+pp@example.org'), null);
  assert.equal(to('snaffle@example.org', 'snafflep@example.org'), null);
  assert.equal(to('snaffle@example.org', 'snaffle+p@example.com'), null);
  assert.equal(to('shop-p@example.org', 'shop-p@example.org'), 'plain', 'an address that ends in -p itself');
  assert.equal(to('shop-p@example.org', 'shop-p+p@example.org'), 'pictures');
  assert.equal(to('shop-p@example.org', 'shop@example.org'), null);
});

test('the address shown: +p, or -p when there is a + already', () => {
  assert.equal(picturesAddress('snaffle@example.org'), 'snaffle+p@example.org');
  assert.equal(picturesAddress('me+snaffle-abc@example.org'), 'me+snaffle-abc-p@example.org');
  assert.equal(picturesAddress(''), '');
});

test('public addresses only', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.ok(isPublicAddress(ip), ip);
  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.100.100.200', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '168.63.129.16', '::1', '::', 'fe80::1', 'fe80::1%eth0', 'fd00:ec2::254', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense', '',
  ]) assert.ok(!isPublicAddress(ip), ip);
});

test('by default nothing local is reached, however it is written', async () => {
  seen.length = 0;
  const o = { anyPort: true };
  for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '0177.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '0.0.0.0']) {
    assert.equal(await one(`http://${host}:${port}/logo.png`, o), 'failed', host);
  }
  // A name that points inside, alone or beside a public address (only the public one may be used).
  assert.equal(await one(`http://evil.example:${port}/logo.png`, { ...o, resolve: async () => ['127.0.0.1'] }), 'failed');
  assert.equal(seen.length, 0);
});

test('the connection goes to the address that was checked: no second lookup', async () => {
  let lookups = 0;
  const resolve = async () => (lookups++ ? ['10.0.0.1'] : ['10.0.0.9', '127.0.0.1']);
  assert.ok(Buffer.isBuffer(await one(`http://rebind.example:${port}/logo.png`, { ...local, resolve })));
  assert.equal(lookups, 1);
  assert.equal(seen.at(-1)!.headers.host, `rebind.example:${port}`);
});

test('refused: other ports, sign-ins in the address, other schemes', async () => {
  const { anyPort: _, ...standardPorts } = local;
  assert.equal(await one(`${base}/logo.png`, standardPorts), 'failed');
  assert.equal(await one(`http://me:pw@127.0.0.1:${port}/logo.png`), 'failed');
  assert.equal(webAddress('//shop.example/a.png'), 'https://shop.example/a.png');
  for (const src of ['file:///etc/passwd', 'data:image/png;base64,AAAA', 'ftp://x.example/a', 'logo.png', '']) assert.equal(webAddress(src), null, src);
});

test('redirects are followed, each one checked, and not for ever', async () => {
  assert.ok(Buffer.isBuffer(await one(`${base}/moved`)));
  assert.equal(await one(`${base}/inside`), 'failed');
  assert.equal(await one(`${base}/file`), 'failed');
  assert.equal(await one(`${base}/loop`), 'failed');
});

test('only real pictures, within size and time; nothing personal sent', async () => {
  assert.equal(await one(`${base}/svg`), 'failed');
  assert.equal(await one(`${base}/missing`), 'failed');
  assert.equal(await one(`${base}/pixel`), 'pixel');
  assert.equal(await one(`${base}/big`, { ...local, maxBytes: 4000 }), 'failed');
  assert.equal(await one(`${base}/slow`, { ...local, timeoutMs: 200 }), 'failed');
  assert.equal(await one('http://hangs.example/a.png', { ...local, timeoutMs: 200, resolve: () => new Promise(() => {}) }), 'failed');
  assert.ok(Buffer.isBuffer(await one(`${base}/logo.png`)));
  const { headers } = seen.at(-1)!;
  assert.equal(headers.cookie, undefined);
  assert.equal(headers.referer, undefined);
  assert.equal(headers.authorization, undefined);
});

test('limits on how many and how much in all', async () => {
  const many = Array.from({ length: MAX_PICTURES + 5 }, (_, i) => `${base}/${i}.png`);
  const got = [...(await fetchPictures([...many, ...many], local)).values()];
  assert.equal(got.length, MAX_PICTURES + 5);
  assert.equal(got.filter((g) => g === 'failed').length, 5);
  const some = [...(await fetchPictures(many.slice(0, 10), { ...local, maxTotalBytes: 3500 })).values()];
  assert.ok(some.filter((g) => g !== 'failed').length <= 3);
});

const HTML = `<p>Hello</p>
  <a href="https://shop.example/go"><img src="BASE/logo.png" alt="Shop"></a>
  <table><tr><th>Item</th><th>Photo</th></tr><tr><td>Tea</td><td><img src="BASE/tea.png"></td></tr></table>
  <img src="BASE/missing" alt="Map"><img src="BASE/pixel">
  <img src="BASE/t1" width="1" height="1"><img src="BASE/t2" style="display:none"><img src="BASE/t3" style="width: 0px">
  <div style="display:none"><img src="BASE/t4"></div><img src="BASE/wide.png" width="100%" style="max-height:1px0">`;

test('hidden and tiny pictures are not asked for', () => {
  const found = remotePictures({ html: HTML.replaceAll('BASE', 'https://shop.example'), text: '', textAsHtml: '' });
  assert.deepEqual(found.map((f) => new URL(f).pathname).sort(), ['/logo.png', '/missing', '/pixel', '/tea.png', '/wide.png']);
});

test('save: fetched pictures become the note\'s own, only when asked', async () => {
  const mail = await simpleParser(
    ['From: me@home.example', 'To: snaffle+p@home.example', 'Subject: Order', 'Content-Type: text/html', '', HTML.replaceAll('BASE', base)].join('\r\n'),
    { skipImageLinks: true },
  );
  seen.length = 0;
  const plain = await runAs(owner, () => saveMail(mail, []));
  assert.equal(seen.length, 0, 'nothing is fetched for the plain address');
  runAs(owner, () => assert.doesNotMatch(getItem(plain.itemId)!.note, /asset\/|127\.0\.0\.1/));

  const { itemId } = await runAs(owner, () => saveMail(mail, [], { pictures: true, fetcher: (a) => fetchPictures(a, local) }));
  runAs(owner, () => {
    const { note } = getItem(itemId)!;
    assert.match(note, /\[!\[\]\(asset\/[0-9a-f]{64}\)\]\(https:\/\/shop\.example\/go\)/);
    assert.match(note, /\| Tea \| !\[\]\(asset\/[0-9a-f]{64}\) \|/);
    assert.match(note, /\[Map\]/, 'one that failed keeps its description');
    assert.match(note, /Not saved: 1 picture from the web couldn't be fetched\./);
    assert.doesNotMatch(note, /127\.0\.0\.1/, 'no link back to the sender');
    const files = udb().prepare('SELECT count(*) AS n FROM item_assets WHERE item_id = ?').get(itemId) as { n: number };
    assert.equal(files.n, 1, 'the same picture is stored once');
  });
  assert.ok(!seen.some((r) => /^\/t\d/.test(r.url!)));
});
