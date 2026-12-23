// Email in (mailin/): which messages are ours, who may send, and an email as a note.
// Run: npm test -w server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simpleParser } from 'mailparser';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser, createSession } = await import('../src/auth/users.ts');
const { runAs, udb } = await import('../src/userdata.ts');
const { getItem } = await import('../src/store/items.ts');
const { createFolder } = await import('../src/store/folders.ts');
const { addressesIn, recipientHeaders, sentTo, checkSender, fromAuthenticated, noteTitle, forwardedFrom, bodyMarkdown, saveMail } = await import('../src/mailin/message.ts');
const settings = await import('../src/mailin/settings.ts');
const { createApp } = await import('../src/app.ts');

let owner = 0;
let cookie = '';
before(async () => {
  owner = (await createUser('mailer', 'a long enough password')).id;
  cookie = `snaffle_session=${createSession(owner)}`;
});
after(() => rmSync(dataDir, { recursive: true, force: true }));

// --- addresses ---------------------------------------------------------------------------------

test('alias address: + part made from the base, any old + part dropped', () => {
  assert.equal(settings.aliasAddress('Me@Example.com', 'abc'), 'me+snaffle-abc@example.com');
  assert.equal(settings.aliasAddress('me+old@example.com', 'abc'), 'me+snaffle-abc@example.com');
  assert.equal(settings.aliasAddress('nonsense', 'abc'), '');
  assert.match(settings.newAliasTag(), /^[a-z2-9]{8}$/);
});

test('sent to: the address in any recipient header, case ignored', () => {
  const headers = ['To: "Me" <ME+snaffle-abc@example.com>, other@example.com\r\nDelivered-To: me@example.com\r\n'];
  assert.deepEqual(addressesIn(['To: A <a@b.co>, c@d.co.']), ['a@b.co', 'c@d.co']);
  assert.ok(sentTo('me+snaffle-abc@example.com', headers));
  assert.ok(sentTo('me@example.com', headers));
  assert.ok(!sentTo('me+snaffle-xyz@example.com', headers));
  assert.ok(!sentTo('', headers));
});

test('recipient headers: only To, Cc, Delivered-To and the like, folded lines joined', () => {
  const header = 'From: me+snaffle-abc@example.com\r\nTo: a@b.co,\r\n  me+snaffle-abc@example.com\r\nSubject: me+snaffle-abc@example.com\r\nX-Original-To: x@y.co\r\n\r\n';
  assert.deepEqual(recipientHeaders(header), ['a@b.co, me+snaffle-abc@example.com', 'x@y.co']);
  assert.ok(!sentTo('me+snaffle-abc@example.com', recipientHeaders('From: me+snaffle-abc@example.com\r\nTo: other@example.com\r\n')));
});

test('allowed senders: addresses and @domains, the rest ignored', () => {
  assert.deepEqual(settings.parseSenders('A@b.com, @Shop.example\n\nnot-an-address a@b.com'), ['a@b.com', '@shop.example']);
});

// --- who may send ------------------------------------------------------------------------------

const PASS = 'mx.example.net; dkim=pass header.d=shop.example; spf=pass smtp.mailfrom=shop.example; dmarc=pass header.from=shop.example';

test('authenticated: the top Authentication-Results must vouch for the From domain', () => {
  assert.ok(fromAuthenticated('bills@shop.example', [PASS]));
  assert.ok(fromAuthenticated('bills@mail.shop.example', ['mx; dkim=pass header.d=shop.example']));
  assert.ok(!fromAuthenticated('bills@shop.example', ['mx; dkim=pass header.d=evil.example; dmarc=fail header.from=shop.example']));
  assert.ok(!fromAuthenticated('bills@shop.example', ['mx; dmarc=pass header.from=other.example']));
  // Only the first (the user's provider's): one further down could have been written by the sender.
  assert.ok(!fromAuthenticated('bills@shop.example', ['mx; dmarc=fail', PASS]));
  assert.ok(!fromAuthenticated('bills@shop.example', []));
});

test('check sender: no list lets everyone in; a list needs a match the provider vouches for', () => {
  assert.deepEqual(checkSender('x@y.z', [], []), { allowed: true });
  assert.ok(checkSender('bills@shop.example', ['@shop.example'], [PASS]).allowed);
  assert.ok(checkSender('bills@shop.example', ['bills@shop.example'], [PASS]).allowed);
  assert.ok(!checkSender('bills@shop.example', ['me@home.example'], [PASS]).allowed);
  assert.ok(!checkSender('bills@shop.example', ['@shop.example'], []).allowed);
  assert.ok(!checkSender('bills@shop.example', ['@shop.example'], ['mx; dmarc=fail header.from=shop.example']).allowed);
});

// --- title, sender, body -------------------------------------------------------------------------

test('title: Fwd:, Re: and the like go', () => {
  assert.equal(noteTitle('Fwd: Re: FW: Your invoice #42'), 'Your invoice #42');
  assert.equal(noteTitle('  '), 'Email');
  assert.equal(noteTitle(undefined), 'Email');
});

test('forwarded: the original sender and date from the forwarded block', () => {
  const gmail = 'See below\n\n---------- Forwarded message ---------\nFrom: Shop <bills@shop.example>\nDate: Mon, 1 Dec 2026 at 09:00\nSubject: Invoice\n';
  assert.deepEqual(forwardedFrom(gmail), { from: 'Shop <bills@shop.example>', date: 'Mon, 1 Dec 2026 at 09:00' });
  const apple = 'Begin forwarded message:\n\nFrom: Shop <bills@shop.example>\nSubject: Invoice\nDate: 1 December 2026 at 09:00:00 GMT\n';
  assert.equal(forwardedFrom(apple)?.from, 'Shop <bills@shop.example>');
  const outlook = '________________________________\nFrom: Shop <bills@shop.example>\nSent: 01 December 2026 09:00\n';
  assert.equal(forwardedFrom(outlook)?.date, '01 December 2026 09:00');
  assert.equal(forwardedFrom('Hello, nothing forwarded here.\nFrom: a sentence'), null);
});

test('body: layout tables become paragraphs, data tables markdown tables, remote pictures their alt text', () => {
  const html = `<html><head><style>p{}</style></head><body>
    <table><tr><td><table><tr><td><p>Thanks for your order</p></td></tr></table></td></tr></table>
    <table><tr><th>Item</th><th>Price</th></tr><tr><td>Tea</td><td>£4</td></tr></table>
    <img src="https://tracker.example/pixel.gif" alt=""><img src="https://shop.example/logo.png" alt="Shop logo">
    <script>alert(1)</script></body></html>`;
  const md = bodyMarkdown({ html, text: '', textAsHtml: '' });
  assert.match(md, /Thanks for your order/);
  assert.match(md, /\| Item \| Price \|\n\| --- \| --- \|\n\| Tea \| £4 \|/);
  assert.match(md, /\[Shop logo\]/);
  assert.doesNotMatch(md, /tracker|https:\/\/shop|alert|p\{\}/);
});

test('body: plain-text mail keeps its lines', () => {
  const md = bodyMarkdown({ html: false, text: 'Line one\nLine two', textAsHtml: '<p>Line one<br/>Line two</p>' });
  assert.match(md, /Line one\s*\n\s*Line two/);
});

// --- saving ----------------------------------------------------------------------------------------

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj ' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj ' +
    '4 0 obj<</Length 44>>stream\nBT /F1 12 Tf 20 100 Td (Invoice total 42) Tj ET\nendstream endobj ' +
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF',
);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function rawMail() {
  const b = 'BOUNDARY';
  return [
    'From: Me <me@home.example>',
    'To: me+snaffle-abc@home.example',
    'Subject: Fwd: Your invoice',
    'Date: Tue, 1 Dec 2026 10:00:00 +0000',
    'Message-ID: <one@home.example>',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${b}"`,
    '',
    `--${b}`,
    'Content-Type: multipart/related; boundary="REL"',
    '',
    '--REL',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>---------- Forwarded message ---------<br>From: Shop &lt;bills@shop.example&gt;<br>Date: 30 Nov 2026</p><p>Here is your invoice.</p><p><img src="cid:logo@shop"></p>',
    '--REL',
    'Content-Type: image/png',
    'Content-ID: <logo@shop>',
    'Content-Transfer-Encoding: base64',
    '',
    PNG.toString('base64'),
    '--REL--',
    `--${b}`,
    'Content-Type: application/pdf; name="invoice.pdf"',
    'Content-Disposition: attachment; filename="invoice.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    PDF.toString('base64'),
    `--${b}`,
    'Content-Type: application/vnd.ms-excel; name="sheet.xls"',
    'Content-Disposition: attachment; filename="sheet.xls"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('not a picture').toString('base64'),
    `--${b}--`,
    '',
  ].join('\r\n');
}

test('save: a note with the inline picture in place, the PDF attached and searchable, the rest listed', async () => {
  const mail = await simpleParser(rawMail());
  const { itemId, title, problems } = await runAs(owner, async () => {
    return saveMail(mail, [createFolder('Bills').id]);
  });
  assert.equal(title, 'Your invoice');
  assert.equal(problems.length, 1);
  runAs(owner, () => {
    const item = getItem(itemId)!;
    assert.equal(item.kind, 'note');
    assert.match(item.note, /Here is your invoice\.\s*\n\s*\n!\[\]\(asset\/[0-9a-f]{64}\)/);
    assert.match(item.note, /\[invoice\.pdf\]\(asset\/[0-9a-f]{64}\)/);
    assert.match(item.note, /Email from: Shop &lt;bills@shop\.example>/);
    assert.match(item.note, /Not saved: sheet\.xls was left out/);
    assert.match(item.text, /Invoice total 42/);
    const files = udb().prepare('SELECT count(*) AS n FROM item_assets WHERE item_id = ?').get(itemId) as { n: number };
    assert.equal(files.n, 2);
    const folders = udb().prepare('SELECT count(*) AS n FROM item_folders WHERE item_id = ?').get(itemId) as { n: number };
    assert.equal(folders.n, 1);
  });
});

// --- settings ------------------------------------------------------------------------------------

test('settings: the password is sealed in the database, and kept when the form leaves it empty', () => {
  runAs(owner, () => {
    const form = {
      enabled: true, host: 'imap.example.com', port: 993, username: 'me@example.com', password: 'app-password-123',
      addressMode: 'alias' as const, baseAddress: 'me@example.com', ownAddress: '', allowedSenders: [], folderId: null,
    };
    settings.saveMailIn(form);
    const stored = (udb().prepare('SELECT password FROM mail_in').get() as { password: string }).password;
    assert.ok(stored && !stored.includes('app-password-123'));
    assert.equal(settings.mailPassword(), 'app-password-123');
    const s = settings.getMailIn();
    assert.ok(s.sinceAt);
    const address = settings.inboxAddress(s);
    assert.match(address, /^me\+snaffle-[a-z2-9]{8}@example\.com$/);

    settings.saveMailIn({ ...form, password: '' });
    assert.equal(settings.mailPassword(), 'app-password-123');
    assert.equal(settings.inboxAddress(settings.getMailIn()), address, 'saving again keeps the alias');

    settings.regenerateAlias();
    assert.notEqual(settings.inboxAddress(settings.getMailIn()), address);

    settings.setMailPosition('7', 40);
    settings.saveMailIn({ ...form, password: '', host: 'imap.other.example' });
    assert.equal(settings.getMailIn().lastUid, 0, 'a different mailbox starts afresh');
    settings.removeMailIn();
    assert.equal(settings.mailPassword(), '');
  });
});

test('settings page: shows the section, refuses bad input and keeps what was typed', async () => {
  const app = createApp();
  const page = await app.request('http://localhost/settings', { headers: { Cookie: cookie } });
  assert.match(await page.text(), /Email in/);
  const res = await app.request('http://localhost/settings/email-in', {
    method: 'POST',
    headers: { Cookie: cookie, Origin: 'http://localhost', Host: 'localhost', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ host: 'imap.example.com', port: '993', username: 'me', password: 'x', addressMode: 'alias', baseAddress: 'nope', senders: '' }).toString(),
  });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.match(html, /Enter your email address/);
  assert.match(html, /value="imap.example.com"/);
  assert.match(html, /name="password" value="x"/, 'the typed password survives the error');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
});

test('settings page: says +p or -p fetches pictures, with the address to use', async () => {
  const { MailInSection } = await import('../src/views/mailin.tsx');
  const html = String(MailInSection({ view: { settings: runAs(owner, settings.getMailIn), address: 'snaffle@example.com', status: { state: 'off' }, folders: [] } }));
  assert.match(html, /Add \+p or -p before the @ to also fetch pictures/);
  assert.match(html, /<code>snaffle\+p@example\.com<\/code>/);
});

test('status line: refreshes itself while connecting, and stops once it knows', async () => {
  const { MailInStatusLine } = await import('../src/views/mailin.tsx');
  const view = (state: 'connecting' | 'watching') => ({
    settings: { ...runAs(owner, settings.getMailIn), host: 'imap.example.com', enabled: true },
    address: 'me+snaffle-x@example.com', status: { state }, folders: [],
  });
  assert.match(String(MailInStatusLine({ view: view('connecting') })), /hx-get="\/settings\/email-in\/status"/);
  assert.doesNotMatch(String(MailInStatusLine({ view: view('watching') })), /hx-get/);
  const app = createApp();
  const res = await app.request('http://localhost/settings/email-in/status', { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
});

test('test connection: the script gets JSON, and cancelling stops a test that hangs', async () => {
  const app = createApp();
  const form = { host: '10.255.255.1', port: '993', username: 'me', password: 'x', addressMode: 'alias', baseAddress: 'me@example.com', senders: '', action: 'test' };
  const headers = { Cookie: cookie, Origin: 'http://localhost', Host: 'localhost', 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'snaffle' };
  const bad = await app.request('http://localhost/settings/email-in', { method: 'POST', headers, body: new URLSearchParams({ ...form, host: '' }).toString() });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /IMAP server/);

  // 10.255.255.1 never answers: the test waits until it's cancelled.
  const { testConnection } = await import('../src/mailin/watcher.ts');
  const cancel = new AbortController();
  const started = Date.now();
  setTimeout(() => cancel.abort(), 200);
  assert.equal(await testConnection({ host: '10.255.255.1', port: 993, username: 'me' }, 'x', cancel.signal), 'Cancelled.');
  assert.ok(Date.now() - started < 2000);
});
