// Email in against a real IMAP server (Dovecot, docker-compose.yml's test profile). Skipped
// unless TEST_IMAP_HOST is set: run it with scripts/dev.sh test-imap.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ImapFlow } from 'imapflow';

const host = process.env.TEST_IMAP_HOST;
const skip = host ? false : 'TEST_IMAP_HOST not set (run scripts/dev.sh test-imap)';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';
process.env.SNAFFLE_TEST_IMAP_SELF_SIGNED = '1';

const { createUser } = await import('../src/auth/users.ts');
const { runAs, udb } = await import('../src/userdata.ts');
const settings = await import('../src/mailin/settings.ts');
const { startMailIn, stopMailIn, mailInStatus, testConnection, DONE_FOLDER } = await import('../src/mailin/watcher.ts');

const LOGIN = 'mailer@example.com';
const PASSWORD = 'app-password';
const mailbox = { host: host ?? '', port: 31993, username: LOGIN };
let owner = 0;
let other: ImapFlow;

const waitFor = async <T>(what: string, fn: () => T | undefined | false, ms = 15_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

const message = (to: string, subject: string, id: string) =>
  [`From: Me <${LOGIN}>`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${id}@example.com>`, 'Content-Type: text/plain', '', `Body of ${subject}`, ''].join('\r\n');

before(async () => {
  if (skip) return;
  owner = (await createUser('imapper', 'a long enough password')).id;
  other = new ImapFlow({ ...mailbox, secure: true, auth: { user: LOGIN, pass: PASSWORD }, logger: false, tls: { rejectUnauthorized: false } });
  await other.connect();
});
after(async () => {
  if (!skip) {
    stopMailIn(owner);
    await other.logout().catch(() => {});
  }
  rmSync(dataDir, { recursive: true, force: true });
});

test('test connection: right and wrong password', { skip }, async () => {
  assert.equal(await testConnection(mailbox, PASSWORD), null);
  assert.match((await testConnection(mailbox, 'wrong')) ?? '', /Sign-in failed/);
});

test('saves mail sent to the alias, moves it, leaves other mail alone', { skip }, async () => {
  // Mail from before email in was switched on is never read.
  await other.append('INBOX', message('mailer+snaffle-old@example.com', 'Before', 'before'));
  await new Promise((r) => setTimeout(r, 1100));
  const address = runAs(owner, () => {
    settings.saveMailIn({
      enabled: true, ...mailbox, password: PASSWORD, addressMode: 'alias', baseAddress: LOGIN, ownAddress: '', allowedSenders: [], folderId: null,
    });
    return settings.inboxAddress(settings.getMailIn());
  });
  startMailIn(owner);
  await waitFor('connected', () => mailInStatus(owner).state === 'watching');

  await other.append('INBOX', message(address, 'Fwd: Gas bill', 'gas'));
  await other.append('INBOX', message('mailer@example.com', 'Private', 'private'));

  const note = await waitFor('the note', () =>
    runAs(owner, () => udb().prepare("SELECT title, note FROM items WHERE kind = 'note'").get() as { title: string; note: string } | undefined),
  );
  assert.equal(note.title, 'Gas bill');
  assert.match(note.note, /Body of Fwd: Gas bill/);

  await new Promise((r) => setTimeout(r, 500));
  const inbox = await other.mailboxOpen('INBOX', { readOnly: true });
  const subjects: string[] = [];
  const seen: boolean[] = [];
  for await (const m of other.fetch('1:*', { envelope: true, flags: true })) {
    subjects.push(m.envelope?.subject ?? '');
    seen.push(m.flags?.has('\\Seen') ?? false);
  }
  assert.ok(inbox.exists >= 2);
  assert.deepEqual(subjects.sort(), ['Before', 'Private']);
  assert.deepEqual(seen, [false, false], 'mail that is not ours is never marked read');
  await other.mailboxClose();
  const done = await other.status(DONE_FOLDER, { messages: true });
  assert.equal(done.messages, 1);
  assert.equal(runAs(owner, () => udb().prepare('SELECT count(*) AS n FROM items').get() as { n: number }).n, 1);
});

test('mail to the -p address is ours too, and its pictures are tried', { skip }, async () => {
  const address = runAs(owner, () => settings.inboxAddress(settings.getMailIn())).replace('@', '-p@');
  const html = message(address, 'With pictures', 'pictures').replace('text/plain', 'text/html').replace('Body of', '<img src="http://127.0.0.1/a.png" alt="Logo"> Body of');
  await other.append('INBOX', html);
  const note = await waitFor('the note', () =>
    runAs(owner, () => udb().prepare("SELECT note FROM items WHERE title = 'With pictures'").get() as { note: string } | undefined),
  );
  assert.match(note.note, /\[Logo\].*Body of/);
  assert.match(note.note, /1 picture from the web couldn't be fetched/, 'a private address is refused');
});

test('a wrong password stops it, without retrying', { skip }, async () => {
  stopMailIn(owner);
  runAs(owner, () => {
    settings.saveMailIn({
      enabled: true, ...mailbox, password: 'wrong', addressMode: 'alias', baseAddress: LOGIN, ownAddress: '', allowedSenders: [], folderId: null,
    });
  });
  startMailIn(owner);
  await waitFor('stopped', () => mailInStatus(owner).state === 'stopped');
  assert.match(runAs(owner, () => settings.getMailIn().lastError) ?? '', /Sign-in failed.*paused/);
});
