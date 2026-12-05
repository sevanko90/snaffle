import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { config, dbPath } from './config.ts';

// Encryption at rest. One secret, ENCRYPTION_KEY, protects:
//  - the database file (and its WAL), via SQLite3 Multiple Ciphers (ChaCha20-Poly1305)
//  - each saved page file, via AES-256-GCM with a key derived from the same secret
// Backups contain only these encrypted files. Losing the key means losing the data.

const DEV_KEY = 'dev-only-insecure-key-do-not-use-in-production';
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

/** Decides the key at startup. Never writes the key anywhere. */
export function resolveEncryptionKey() {
  if (config.encryptionKey) return;
  if (fs.existsSync(dbPath())) throw new LockedError('Data exists but ENCRYPTION_KEY is not set.');
  config.encryptionKey = generateKey();
  keySource = 'generated';
}

export function assertEncryptionKey() {
  const key = config.encryptionKey;
  if (!key) throw new Error('ENCRYPTION_KEY is not set.');
  if (key.length < MIN_LENGTH) throw new Error(`ENCRYPTION_KEY must be at least ${MIN_LENGTH} characters.`);
  if (key === DEV_KEY && config.publicUrl.protocol === 'https:') {
    throw new Error('ENCRYPTION_KEY is the development key. Set a real key for an HTTPS deployment.');
  }
}

// --- database ----------------------------------------------------------------------------------

type KeyedDb = { pragma(source: string, options?: { simple?: boolean }): unknown; prepare(sql: string): { get(): unknown } };

/** Applies the key to a just-opened database and proves it works (a wrong key fails here). */
export function unlockDatabase(db: KeyedDb, file: string) {
  db.pragma(`cipher = 'chacha20'`);
  db.pragma(`key = '${config.encryptionKey.replace(/'/g, "''")}'`);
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

// --- page files ------------------------------------------------------------------------------

const MAGIC = Buffer.from('SNAFL1');
let pageKey: Buffer | undefined;

function getPageKey(): Buffer {
  pageKey ??= Buffer.from(hkdfSync('sha256', config.encryptionKey, 'snaffle', 'saved pages v1', 32));
  return pageKey;
}

/** Layout: "SNAFL1" | 12-byte IV | ciphertext | 16-byte GCM tag. */
export function encryptBytes(plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getPageKey(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, body, cipher.getAuthTag()]);
}

export function decryptBytes(data: Buffer): Buffer {
  if (!data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not an encrypted Snaffle file');
  const iv = data.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = data.subarray(data.length - 16);
  const body = data.subarray(MAGIC.length + 12, data.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', getPageKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

// --- archived-file fingerprints ------------------------------------------------------------

let assetIdKey: Buffer | undefined;

/**
 * Content fingerprint for an archived file: HMAC-SHA256 keyed from ENCRYPTION_KEY. Identical
 * files get the same id (stored once), but without the key nobody can compute the id of a
 * known file to test whether it's in the archive.
 */
export function assetId(content: Buffer): string {
  assetIdKey ??= Buffer.from(hkdfSync('sha256', config.encryptionKey, 'snaffle', 'asset ids v1', 32));
  return createHmac('sha256', assetIdKey).update(content).digest('hex');
}
