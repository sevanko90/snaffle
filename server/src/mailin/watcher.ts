import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { db as accounts } from '../db.ts';
import { log } from '../log.ts';
import { runAs } from '../userdata.ts';
import { getFolder } from '../store/folders.ts';
import { checkSender, recipientHeaders, saveMail, sentTo } from './message.ts';
import {
  getMailIn, inboxAddress, mailPassword, markSaved, setMailError, setMailPosition, setMailSaved, wasSaved,
  type MailInSettings,
} from './settings.ts';

// Email in: for each user who has switched it on, one IMAP connection that stays open and IDLEs,
// so the mail server tells us when something arrives; no repeated sign-ins. On each connect and
// each new message, it reads the headers of INBOX messages it hasn't seen, saves those sent to the
// user's Snaffle address as notes, and moves them to the "Snaffled" folder. Other mail is never
// opened, flagged or marked read.
//
// A failed sign-in stops it (retrying a wrong password is what gets accounts locked) until the
// settings are saved again. Network trouble is retried, waiting longer each time.

export const DONE_FOLDER = 'Snaffled';
const MAX_MESSAGE_BYTES = 60 * 1024 * 1024;
const RETRY_FIRST_MS = 30_000;
const RETRY_MAX_MS = 30 * 60_000;

export type MailInState = 'off' | 'connecting' | 'watching' | 'waiting' | 'stopped';

/** What the Settings page shows: the state now, and when the next try is if it's waiting. */
export type MailInStatus = { state: MailInState; retryAt?: number };

type ImapError = Error & { authenticationFailed?: boolean; responseText?: string; code?: string };

/** A sign-in or connection error in words for the Settings page. */
export function describeError(err: unknown): string {
  const e = err as ImapError;
  if (e?.authenticationFailed) return `Sign-in failed${e.responseText ? `: ${e.responseText}` : ''}. Check the username and app password.`;
  if (e?.code === 'ENOTFOUND') return "Can't find that server. Check the host name.";
  if (e?.code === 'ECONNREFUSED') return 'The server refused the connection. Check the host and port.';
  if (e?.code === 'ETIMEDOUT' || e?.code === 'ETIMEOUT' || /in required time|timed? ?out/i.test(e?.message ?? '')) {
    return "The server didn't answer in time.";
  }
  if (e?.code === 'CERT_HAS_EXPIRED' || /certificate/i.test(e?.message ?? '')) return `The server's certificate isn't valid (${e.message}).`;
  return e?.responseText || e?.message || 'Unknown error.';
}

function client(s: Pick<MailInSettings, 'host' | 'port' | 'username'>, password: string): ImapFlow {
  return new ImapFlow({
    host: s.host,
    port: s.port,
    secure: true,
    auth: { user: s.username, pass: password },
    logger: false,
    // Restart IDLE before the 29 minutes servers may wait before dropping it (RFC 2177).
    maxIdleTime: 25 * 60_000,
    connectionTimeout: 30_000,
    greetingTimeout: 20_000,
    socketTimeout: 5 * 60_000,
    clientInfo: { name: 'Snaffle' },
    // Tests only (test/mailin-imap.test.ts): the test mail server's certificate is self-signed.
    ...(process.env.SNAFFLE_TEST_IMAP_SELF_SIGNED === '1' ? { tls: { rejectUnauthorized: false } } : {}),
  });
}

const TEST_TIMEOUT_MS = 20_000;

/**
 * Signs in and out, for "Test connection". Resolves to an error message, or null if it worked.
 * Gives up after 20 seconds, or when `signal` aborts (the browser cancelled the test).
 */
export async function testConnection(
  s: Pick<MailInSettings, 'host' | 'port' | 'username'>,
  password: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return 'Cancelled.';
  const c = client(s, password);
  c.on('error', () => {});
  // A dead host can keep connect() waiting (DNS, TCP) however the client is closed, so the
  // timeout and the cancel answer at once and close the client behind them.
  let timer: NodeJS.Timeout | undefined;
  let onAbort = () => {};
  const giveUp = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve("The server didn't answer in time. Check the host name and port."), TEST_TIMEOUT_MS);
    onAbort = () => resolve('Cancelled.');
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const attempt = (async () => {
    try {
      await c.connect();
      await c.mailboxOpen('INBOX', { readOnly: true });
      await c.logout();
      return null;
    } catch (err) {
      return describeError(err);
    }
  })();
  try {
    return await Promise.race([attempt, giveUp]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    c.close();
  }
}

class Watcher {
  private imap: ImapFlow | null = null;
  private stopped = false;
  private retryMs = RETRY_FIRST_MS;
  private retryTimer: NodeJS.Timeout | null = null;
  private busy: Promise<void> = Promise.resolve();
  private again = false;
  /** Messages that failed to save, by UID: tried at most three times, then left in the inbox. */
  private failures = new Map<number, number>();
  status: MailInStatus = { state: 'connecting' };

  constructor(readonly userId: number) {}

  start() {
    void this.connect();
  }

  stop() {
    this.stopped = true;
    this.status = { state: 'off' };
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const imap = this.imap;
    this.imap = null;
    if (imap) imap.logout().catch(() => imap.close());
  }

  private as<T>(fn: () => T): T {
    return runAs(this.userId, fn);
  }

  private async connect() {
    if (this.stopped) return;
    const s = this.as(getMailIn);
    const password = this.as(mailPassword);
    this.status = { state: 'connecting' };
    const imap = client(s, password);
    this.imap = imap;
    imap.on('error', (err: Error) => log.warn(`Email in (user ${this.userId}): ${describeError(err)}`));
    imap.on('close', () => {
      if (this.imap === imap && !this.stopped) this.retry('The connection closed.');
    });
    imap.on('exists', () => this.check());
    try {
      await imap.connect();
      await imap.mailboxOpen('INBOX');
    } catch (err) {
      if (this.imap !== imap) return;
      this.imap = null;
      imap.close();
      if ((err as ImapError).authenticationFailed) {
        // Never retried: a wrong password tried again and again gets the account locked.
        this.status = { state: 'stopped' };
        this.as(() => setMailError(`${describeError(err)} Email in is paused until you save the settings again.`));
        log.warn(`Email in (user ${this.userId}): sign-in failed; paused until the settings are saved.`);
      } else {
        this.retry(describeError(err));
      }
      return;
    }
    this.retryMs = RETRY_FIRST_MS;
    this.status = { state: 'watching' };
    this.as(() => setMailError(null));
    this.check();
  }

  private retry(reason: string) {
    if (this.stopped) return;
    const imap = this.imap;
    this.imap = null;
    imap?.close();
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
    this.status = { state: 'waiting', retryAt: Date.now() + wait };
    this.as(() => setMailError(reason));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, wait);
    this.retryTimer.unref();
  }

  /** Reads what's new; one run at a time, and one more if mail came in meanwhile. */
  private check() {
    if (this.again) return;
    this.again = true;
    this.busy = this.busy.then(async () => {
      this.again = false;
      const imap = this.imap;
      if (!imap || this.stopped) return;
      try {
        await this.readNew(imap);
      } catch (err) {
        log.warn(`Email in (user ${this.userId}): ${describeError(err)}`);
        if (this.imap === imap) this.retry(describeError(err));
      }
    });
  }

  private async readNew(imap: ImapFlow) {
    const box = imap.mailbox;
    if (!box) return;
    let s = this.as(getMailIn);
    const validity = String(box.uidValidity);
    // A new UIDVALIDITY means the server renumbered the messages: start over (saved ones are
    // recognised by their Message-ID, and mail from before since_at is skipped).
    let last = s.uidValidity === validity ? s.lastUid : 0;
    if (s.uidValidity !== validity) this.as(() => setMailPosition(validity, 0));
    const since = new Date((s.sinceAt ?? Math.floor(Date.now() / 1000)) * 1000);
    const found = await imap.search({ uid: `${last + 1}:*`, since: new Date(since.getTime() - 86400_000) }, { uid: true });
    const uids = (found || []).filter((u) => u > last).sort((a, b) => a - b);
    if (!uids.length) return;

    for (const uid of uids) {
      if (this.stopped || this.imap !== imap) return;
      s = this.as(getMailIn);
      const address = inboxAddress(s);
      // The whole header (BODY.PEEK[HEADER]): asking for some fields only trips up some servers.
      const head = await imap.fetchOne(String(uid), { uid: true, internalDate: true, size: true, headers: true }, { uid: true });
      const arrived = head && head.internalDate ? new Date(head.internalDate).getTime() : 0;
      const recipients = head && head.headers ? recipientHeaders(head.headers.toString('utf8')) : [];
      const sent = sentTo(address, recipients);
      if (head && sent && arrived >= since.getTime()) {
        try {
          await this.take(imap, uid, head.size ?? 0, s, sent === 'pictures');
        } catch (err) {
          if (!imap.usable) throw err; // the connection went: retried on reconnecting
          const tries = (this.failures.get(uid) ?? 0) + 1;
          this.failures.set(uid, tries);
          if (tries < 3) throw err;
          this.failures.delete(uid);
          this.as(() => setMailError(`A message couldn't be saved (${describeError(err)}). It's still in your inbox.`));
        }
      }
      last = uid;
      this.as(() => setMailPosition(validity, last));
    }
  }

  /** Saves one message sent to the Snaffle address, then moves it out of the inbox. `pictures`: it
   * was sent to the +p or -p address, so pictures it shows from the web are fetched too. */
  private async take(imap: ImapFlow, uid: number, size: number, s: MailInSettings, pictures: boolean) {
    if (size > MAX_MESSAGE_BYTES) {
      this.as(() => setMailError(`A message of ${Math.round(size / 1048576)} MB was too big to save (the limit is ${MAX_MESSAGE_BYTES / 1048576} MB). It's still in your inbox.`));
      return;
    }
    // The whole message in one fetch (it's under the size limit); BODY.PEEK, so it isn't marked read.
    const msg = await imap.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
    if (!msg || !msg.source) return;
    const mail = await simpleParser(msg.source, { skipImageLinks: true, skipTextToHtml: false });
    const auth = mail.headerLines.filter((h) => h.key === 'authentication-results').map((h) => h.line.replace(/^[^:]*:\s*/, ''));
    const from = mail.from?.value[0]?.address ?? '';
    const check = checkSender(from, s.allowedSenders, auth);
    if (!check.allowed) {
      this.as(() => setMailError(`Not saved: "${mail.subject ?? 'a message'}" (${check.reason}). It's still in your inbox.`));
      return;
    }
    const messageId = mail.messageId || `uid:${imap.mailbox && imap.mailbox.uidValidity}:${uid}`;
    if (!this.as(() => wasSaved(messageId))) {
      const folderIds = s.folderId != null && this.as(() => getFolder(s.folderId!)) ? [s.folderId] : [];
      const saved = await runAs(this.userId, () => saveMail(mail, folderIds, { pictures }));
      this.as(() => {
        markSaved(messageId, saved.itemId);
        setMailSaved(saved.title);
      });
      log.info(`Email in (user ${this.userId}): saved an email as a note.`);
    }
    await this.moveDone(imap, uid);
  }

  private async moveDone(imap: ImapFlow, uid: number) {
    try {
      await imap.mailboxCreate(DONE_FOLDER);
    } catch {
      // Already there (servers say so in different ways).
    }
    await imap.messageMove(String(uid), DONE_FOLDER, { uid: true });
  }
}

// --- one watcher per user -----------------------------------------------------------------------

const watchers = new Map<number, Watcher>();

/** Starts (or restarts, after a settings change) the user's watcher if email in is on. */
export function startMailIn(userId: number) {
  stopMailIn(userId);
  const s = runAs(userId, getMailIn);
  if (!s.enabled || !s.host || !s.username || !s.hasPassword || !inboxAddress(s)) return;
  const w = new Watcher(userId);
  watchers.set(userId, w);
  w.start();
}

export function stopMailIn(userId: number) {
  watchers.get(userId)?.stop();
  watchers.delete(userId);
}

export function mailInStatus(userId: number): MailInStatus {
  return watchers.get(userId)?.status ?? { state: 'off' };
}

/** At startup: a watcher for every enabled user who has switched email in on. */
export function startAllMailIn() {
  const users = accounts.prepare('SELECT id FROM users WHERE disabled = 0').all() as { id: number }[];
  for (const { id } of users) {
    try {
      startMailIn(id);
    } catch (err) {
      log.warn(`Email in (user ${id}) didn't start: ${(err as Error).message}`);
    }
  }
}

export function stopAllMailIn() {
  for (const id of [...watchers.keys()]) stopMailIn(id);
}
