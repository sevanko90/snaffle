import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { accountsDbPath, config } from './config.ts';

// Encryption at rest. One secret, ENCRYPTION_KEY (the server key), protects everything:
//  - users.db (accounts), keyed with the server key directly
//  - each user's data: every user has a random secret, stored in users.db encrypted with a key
//    derived from the server key. That secret keys the user's database, and keys derived from
//    it encrypt their saved pages and archived files and fingerprint those files.
// So one server key unlocks the whole server (backups, restore), while each user's data has its
// own keys: files can't be mixed between users, and per-user export or re-keying stays possible.
// Separation between users is enforced by the application: anyone holding the server key can
// decrypt everything. Losing the key means losing the data.

const DEV_KEY = 'dev-only-insecure-key-do-not-use-in-production';
/** The value in deploy/.env.example, for the owner to replace. Never accepted as a key. */
export const KEY_PLACEHOLDER = 'REPLACE_ME';
const MIN_LENGTH = 32;

export function generateKey(): string {
  return randomBytes(32).toString('base64url');
}

/** Thrown at startup when data exists but no key is configured: the server starts locked. */
export class LockedError extends Error {}

/**
 * Where the key came from:
 *  - 'env': ENCRYPTION_KEY is set (normal operation).
 *  - 'generated': first run with no key. A key was created in memory and is shown during setup;
 *    the owner must add it to the host's settings before the server next restarts.
 */
export let keySource: 'env' | 'generated' = 'env';

/** True if ENCRYPTION_KEY was the placeholder (treated as not set). */
export let keyWasPlaceholder = false;

/**
 * Decides the key at startup. Never writes the key anywhere. The placeholder counts as no key:
 * on a new server, setup creates and shows a key to replace it with; once data exists, the
 * server stays locked until it's replaced.
 */
export function resolveEncryptionKey() {
  if (config.encryptionKey.trim() === KEY_PLACEHOLDER) {
    keyWasPlaceholder = true;
    config.encryptionKey = '';
  }
  if (config.encryptionKey) return;
  if (fs.existsSync(accountsDbPath())) throw new LockedError('Data exists but ENCRYPTION_KEY is not set.');
  config.encryptionKey = generateKey();
  keySource = 'generated';
}

export function assertEncryptionKey() {
  const key = config.encryptionKey;
  if (!key) throw new Error('ENCRYPTION_KEY is not set.');
  if (key.trim() === KEY_PLACEHOLDER) throw new Error(`ENCRYPTION_KEY is still the placeholder ${KEY_PLACEHOLDER}. Replace it with your key.`);
  if (key.length < MIN_LENGTH) throw new Error(`ENCRYPTION_KEY must be at least ${MIN_LENGTH} characters.`);
  if (key === DEV_KEY && config.publicUrl.protocol === 'https:') {
    throw new Error('ENCRYPTION_KEY is the development key. Set a real key for an HTTPS deployment.');
  }
}

// --- databases ---------------------------------------------------------------------------------

type KeyedDb = { pragma(source: string, options?: { simple?: boolean }): unknown; prepare(sql: string): { get(): unknown } };

/** Applies a key to a just-opened database and proves it works (a wrong key fails here). */
export function unlockDatabase(db: KeyedDb, file: string, key: string = config.encryptionKey) {
  db.pragma(`cipher = 'chacha20'`);
  db.pragma(`key = '${key.replace(/'/g, "''")}'`);
  try {
    db.prepare('SELECT count(*) FROM sqlite_master').get();
  } catch {
    throw new Error(
      `Can't open ${file} with this ENCRYPTION_KEY. Either the key is wrong (use the key the data ` +
        `was created with) or the file isn't an encrypted Snaffle database.`,
    );
  }
}

/** Short, non-secret identifier of the key, stored in backup manifests. */
export function keyFingerprint(): string {
  return createHmac('sha256', config.encryptionKey).update('snaffle key fingerprint v1').digest('hex').slice(0, 16);
}

// --- per-user secrets ------------------------------------------------------------------------

const derive = (secret: string | Buffer, info: string) => Buffer.from(hkdfSync('sha256', secret, 'snaffle', info, 32));
let wrapKey: Buffer | undefined;

/** A new user's secret: random, shown to nobody, stored only wrapped (see wrapUserSecret). */
export const newUserSecret = () => randomBytes(32).toString('base64url');

/** Encrypts a user's secret with a key derived from the server key, for storing in users.db. */
export function wrapUserSecret(secret: string): string {
  wrapKey ??= derive(config.encryptionKey, 'user secrets v1');
  return sealWith(wrapKey, Buffer.from(secret, 'utf8')).toString('base64');
}

export function unwrapUserSecret(wrapped: string): string {
  wrapKey ??= derive(config.encryptionKey, 'user secrets v1');
  return openWith(wrapKey, Buffer.from(wrapped, 'base64')).toString('utf8');
}

export type UserKeys = { dbKey: string; pageKey: Buffer; assetIdKey: Buffer; linkKey: Buffer; mailKey: Buffer };

/** The keys for one user's data, all derived from their secret. */
export function userKeys(secret: string): UserKeys {
  return {
    dbKey: secret,
    pageKey: derive(secret, 'saved pages v1'),
    assetIdKey: derive(secret, 'asset ids v1'),
    linkKey: derive(secret, 'print links v1'),
    // Seals the password of their email-in mailbox inside their (already encrypted) database, so
    // it never reads as plain text in a query, log or export.
    mailKey: derive(secret, 'mail password v1'),
  };
}

// --- files -------------------------------------------------------------------------------------

const MAGIC = Buffer.from('SNAFL1');

/** AES-256-GCM. Layout: "SNAFL1" | 12-byte IV | ciphertext | 16-byte GCM tag. */
export function sealWith(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, body, cipher.getAuthTag()]);
}

export function openWith(key: Buffer, data: Buffer): Buffer {
  if (!data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not an encrypted Snaffle file');
  const iv = data.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = data.subarray(data.length - 16);
  const body = data.subarray(MAGIC.length + 12, data.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

/**
 * Content fingerprint for an archived file: HMAC-SHA256 with the user's asset-id key. Identical
 * files are stored once per user, but without the key nobody can compute the id of a known
 * file to test whether it's in someone's archive.
 */
export function assetId(key: Buffer, content: Buffer): string {
  return createHmac('sha256', key).update(content).digest('hex');
}

// --- print links -------------------------------------------------------------------------------

/** How long the files of a "page as saved" export can be fetched without signing in. */
export const PRINT_LINK_SECONDS = 3600;

const printSig = (key: Buffer, itemId: number, expires: number) =>
  createHmac('sha256', key).update(`print v1 ${itemId} ${expires}`).digest('base64url');

/**
 * A path segment ("<expires>-<signature>") that lets the export of one saved page load that
 * page's files for an hour without a session (the export runs with an opaque origin, so it
 * can't send the cookie). Signed with the owner's own link key.
 */
export function printLinkToken(key: Buffer, itemId: number, now = Date.now() / 1000): string {
  const expires = Math.floor(now) + PRINT_LINK_SECONDS;
  return `${expires}-${printSig(key, itemId, expires)}`;
}

export function printLinkValid(key: Buffer, itemId: number, token: string, now = Date.now() / 1000): boolean {
  const m = /^(\d{1,12})-([\w-]{43})$/.exec(token);
  if (!m) return false;
  const expires = Number(m[1]);
  if (expires < now || expires > now + PRINT_LINK_SECONDS + 60) return false;
  const want = Buffer.from(printSig(key, itemId, expires));
  const got = Buffer.from(m[2]!);
  return want.length === got.length && timingSafeEqual(want, got);
}
