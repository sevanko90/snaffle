import { randomBytes } from 'node:crypto';
import { openWith, sealWith } from '../crypto.ts';
import { current, udb } from '../userdata.ts';

// A user's email-in settings: the mailbox Snaffle signs in to, the address it saves mail sent to,
// and who may send. One row in their own (encrypted) database, so it travels with backups; the
// password is sealed again with their mail key on top.

export type AddressMode = 'alias' | 'own';

export type MailInSettings = {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  addressMode: AddressMode;
  baseAddress: string;
  aliasTag: string;
  ownAddress: string;
  allowedSenders: string[];
  folderId: number | null;
  sinceAt: number | null;
  uidValidity: string | null;
  lastUid: number;
  lastSavedAt: number | null;
  lastSavedTitle: string | null;
  lastError: string | null;
  lastErrorAt: number | null;
};

type Row = {
  enabled: number;
  host: string;
  port: number;
  username: string;
  password: string;
  address_mode: AddressMode;
  base_address: string;
  alias_tag: string;
  own_address: string;
  allowed_senders: string;
  folder_id: number | null;
  since_at: number | null;
  uid_validity: string | null;
  last_uid: number;
  last_saved_at: number | null;
  last_saved_title: string | null;
  last_error: string | null;
  last_error_at: number | null;
};

const EMPTY: Row = {
  enabled: 0, host: '', port: 993, username: '', password: '', address_mode: 'alias', base_address: '', alias_tag: '',
  own_address: '', allowed_senders: '', folder_id: null, since_at: null, uid_validity: null, last_uid: 0,
  last_saved_at: null, last_saved_title: null, last_error: null, last_error_at: null,
};

const row = (): Row => (udb().prepare('SELECT * FROM mail_in WHERE id = 1').get() as Row | undefined) ?? EMPTY;

export function getMailIn(): MailInSettings {
  const r = row();
  return {
    enabled: !!r.enabled,
    host: r.host,
    port: r.port,
    username: r.username,
    hasPassword: !!r.password,
    addressMode: r.address_mode,
    baseAddress: r.base_address,
    aliasTag: r.alias_tag,
    ownAddress: r.own_address,
    allowedSenders: parseSenders(r.allowed_senders),
    folderId: r.folder_id,
    sinceAt: r.since_at,
    uidValidity: r.uid_validity,
    lastUid: r.last_uid,
    lastSavedAt: r.last_saved_at,
    lastSavedTitle: r.last_saved_title,
    lastError: r.last_error,
    lastErrorAt: r.last_error_at,
  };
}

/** The mailbox password, unsealed; empty if none is saved. */
export function mailPassword(): string {
  const sealed = row().password;
  if (!sealed) return '';
  return openWith(current().keys.mailKey, Buffer.from(sealed, 'base64')).toString('utf8');
}

const seal = (password: string) => sealWith(current().keys.mailKey, Buffer.from(password, 'utf8')).toString('base64');

function ensureRow() {
  udb().prepare('INSERT OR IGNORE INTO mail_in (id) VALUES (1)').run();
}

export type MailInForm = {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  /** Empty: keep the saved one. */
  password: string;
  addressMode: AddressMode;
  baseAddress: string;
  ownAddress: string;
  allowedSenders: string[];
  folderId: number | null;
};

/**
 * Saves the settings. Changing the mailbox or address, or switching it on, starts afresh: only
 * mail that arrives from now on is read, and the last error is cleared.
 */
export function saveMailIn(f: MailInForm) {
  ensureRow();
  const before = row();
  const mailboxChanged = before.host !== f.host || before.port !== f.port || before.username !== f.username;
  const restart = mailboxChanged || (f.enabled && !before.enabled);
  const aliasTag = before.alias_tag || newAliasTag();
  udb()
    .prepare(
      `UPDATE mail_in SET enabled = ?, host = ?, port = ?, username = ?, password = coalesce(?, password), address_mode = ?,
         base_address = ?, alias_tag = ?, own_address = ?, allowed_senders = ?, folder_id = ?, last_error = NULL, last_error_at = NULL,
         since_at = CASE WHEN ? THEN unixepoch() ELSE since_at END,
         uid_validity = CASE WHEN ? THEN NULL ELSE uid_validity END,
         last_uid = CASE WHEN ? THEN 0 ELSE last_uid END,
         updated_at = unixepoch()
       WHERE id = 1`,
    )
    .run(
      f.enabled ? 1 : 0, f.host, f.port, f.username, f.password ? seal(f.password) : null, f.addressMode,
      f.baseAddress, aliasTag, f.ownAddress, f.allowedSenders.join('\n'), f.folderId,
      restart ? 1 : 0, mailboxChanged ? 1 : 0, mailboxChanged ? 1 : 0,
    );
}

/** A new alias: the old one stops working at once. */
export function regenerateAlias() {
  ensureRow();
  udb().prepare('UPDATE mail_in SET alias_tag = ?, updated_at = unixepoch() WHERE id = 1').run(newAliasTag());
}

/** Clears everything, password included. */
export function removeMailIn() {
  udb().prepare('DELETE FROM mail_in').run();
}

export function setMailPosition(uidValidity: string, lastUid: number) {
  udb().prepare('UPDATE mail_in SET uid_validity = ?, last_uid = ? WHERE id = 1').run(uidValidity, lastUid);
}

export function setMailError(message: string | null) {
  udb()
    .prepare('UPDATE mail_in SET last_error = ?, last_error_at = CASE WHEN ? IS NULL THEN NULL ELSE unixepoch() END WHERE id = 1')
    .run(message, message);
}

export function setMailSaved(title: string) {
  udb().prepare('UPDATE mail_in SET last_saved_at = unixepoch(), last_saved_title = ? WHERE id = 1').run(title.slice(0, 300));
}

export function wasSaved(messageId: string): boolean {
  return !!udb().prepare('SELECT 1 FROM mail_in_saved WHERE message_id = ?').get(messageId);
}

export function markSaved(messageId: string, itemId: number | null) {
  udb().prepare('INSERT OR REPLACE INTO mail_in_saved (message_id, item_id) VALUES (?, ?)').run(messageId, itemId);
}

// --- addresses ---------------------------------------------------------------------------------

const TAG_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789'; // no 0/o, 1/l: read aloud or typed

export function newAliasTag(): string {
  return [...randomBytes(8)].map((b) => TAG_CHARS[b % TAG_CHARS.length]).join('');
}

const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

export const isAddress = (s: string) => ADDRESS.test(s);

/** me@example.com with tag x7k2 → me+snaffle-x7k2@example.com (any +part already there goes). */
export function aliasAddress(base: string, tag: string): string {
  const at = base.lastIndexOf('@');
  if (at < 1 || !tag) return '';
  const local = base.slice(0, at).replace(/\+.*$/, '');
  return `${local}+snaffle-${tag}@${base.slice(at + 1)}`.toLowerCase();
}

/** The address mail must be sent to, or '' if it isn't set up yet. */
export function inboxAddress(s: Pick<MailInSettings, 'addressMode' | 'baseAddress' | 'aliasTag' | 'ownAddress'>): string {
  if (s.addressMode === 'own') return s.ownAddress.trim().toLowerCase();
  return s.baseAddress ? aliasAddress(s.baseAddress.trim(), s.aliasTag) : '';
}

/**
 * The address to show for "with pictures from the web": +p before the @, or -p if there's already
 * a + (mail apps and providers can be fussy about two). Both are accepted (message.ts, sentTo).
 */
export function picturesAddress(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return '';
  const local = address.slice(0, at);
  return `${local}${local.includes('+') ? '-p' : '+p'}${address.slice(at)}`;
}

/** One address or @domain a line (commas and spaces work too), lower case, without repeats. */
export function parseSenders(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.split(/[\s,;]+/)) {
    const s = raw.trim().toLowerCase().replace(/^<|>$/g, '');
    if (!s) continue;
    if (isAddress(s) || /^@[^\s@]+\.[^\s@]+$/.test(s)) out.add(s);
  }
  return [...out];
}
