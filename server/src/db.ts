import fs from 'node:fs';
import Database from 'better-sqlite3-multiple-ciphers';
import { accountsDbPath, config, legacyDbPath, userDataRoot } from './config.ts';
import { assertLocalFilesystem } from './fscheck.ts';
import { log } from './log.ts';
import { assertEncryptionKey, keySource, resolveEncryptionKey, unlockDatabase } from './crypto.ts';

// The accounts database (users.db): users, sign-in sessions, extension tokens, passkeys,
// invites and password-reset links. Each user's clips live in their own database; see
// userdata.ts.

export type DB = Database.Database;

// Each entry runs once, in order. Never edit a released migration: append a new one.
// Project rule: changes are additive and non-breaking. A newer database must still work with the
// previous release's code, so people can roll back: add tables, or columns with defaults; don't
// rename, drop or repurpose anything. A change that can't follow this needs written guidance
// (release notes, README "Upgrading") on how to handle it before it ships.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    webauthn_user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    disabled INTEGER NOT NULL DEFAULT 0,
    data_key TEXT NOT NULL,             -- the user's secret, encrypted with the server key
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_seen_at INTEGER
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE api_tokens (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_used_at INTEGER
  );

  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,                -- credential id, base64url
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT,                    -- JSON array
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_used_at INTEGER
  );

  CREATE TABLE invites (
    id INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    note TEXT NOT NULL DEFAULT '',      -- who it's for, as a reminder for the admin
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    used_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE reset_links (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER NOT NULL
  );
  `,
  // 2: share links (see store/shares.ts). A share lives in its owner's database; this finds whose
  // database a link belongs to, by the hash of its token. Deleting the user deletes their links.
  `
  CREATE TABLE share_links (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    share_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX share_links_user ON share_links(user_id, share_id);
  `,
];

/**
 * A migration: SQL, run in one transaction. `editsSchema` is for one that edits a table's stored
 * definition (PRAGMA writable_schema, and schema_version so SQLite reads it again), which
 * defensive mode otherwise refuses: it is lifted for that migration alone, and the database's
 * integrity is checked before it commits.
 */
export type Migration = string | { editsSchema: true; run: (db: DB) => void };

/** Brings a database up to date. `name` labels it in the log (left out for in-memory ones). */
export function migrate(db: DB, migrations: readonly Migration[], name?: string) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (version > migrations.length && name) {
    // Fine under the additive rule above (an older release running on newer data); noted in case not.
    log.warn(`${name} is at schema ${version}, newer than this release (${migrations.length}). Carrying on: newer changes are additive.`);
  }
  for (let i = version; i < migrations.length; i++) {
    const migration = migrations[i]!;
    const editsSchema = typeof migration !== 'string';
    if (editsSchema) db.unsafeMode(true);
    db.exec('BEGIN');
    try {
      if (editsSchema) migration.run(db);
      else db.exec(migration);
      if (editsSchema) {
        const check = db.prepare('PRAGMA integrity_check').pluck().all();
        if (check.join() !== 'ok') throw new Error(`Integrity check failed: ${check.join('; ')}`);
      }
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      if (name) log.error(`${name}: update to schema ${i + 1} failed; left at schema ${i}, unchanged.`, err);
      throw err;
    } finally {
      if (editsSchema) db.unsafeMode(false);
    }
    // Creating a new database isn't news; updating an existing one is.
    if (name && version > 0) log.info(`${name}: updated to schema ${i + 1}.`);
  }
}

/** Creates the data folders and refuses network filesystems. Runs at startup, before setup. */
function prepareDataDir() {
  if (fs.existsSync(legacyDbPath()) && !fs.existsSync(accountsDbPath())) {
    throw new Error(
      `${config.dataDir} holds data from the single-user version of Snaffle, which this version can't read. ` +
        'Start with an empty data folder.',
    );
  }
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(userDataRoot(), { recursive: true });
  assertLocalFilesystem(config.dataDir, config.allowNetworkFs);
}

/** Opens an encrypted database file (created encrypted if new). Throws on a wrong key. */
export function openEncrypted(file: string, options: { readonly?: boolean; key?: string } = {}): DB {
  const db = new Database(file, { readonly: options.readonly ?? false });
  try {
    unlockDatabase(db, file, options.key);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

/** Opens a database for normal use: encrypted, WAL, foreign keys, temp data kept in memory. */
export function openForUse(file: string, key?: string): DB {
  const db = openEncrypted(file, { key });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY; -- no unencrypted temp files on disk
  `);
  return db;
}

function open(): DB {
  assertEncryptionKey();
  prepareDataDir();
  const db = openForUse(accountsDbPath());
  migrate(db, MIGRATIONS, 'users.db');
  return db;
}

/**
 * First run with a generated key: keep the accounts database in memory until the first account
 * is created, so nothing is written to disk under a key the owner hasn't seen yet. If the
 * server restarts before then, setup simply starts again with a new key.
 */
function openInMemory(): DB {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db, MIGRATIONS);
  return db;
}

prepareDataDir();
resolveEncryptionKey();
let inMemory = keySource === 'generated' && !fs.existsSync(accountsDbPath());

// `let` so a restore can swap in a new database file; ES module imports see the new value.
export let db = inMemory ? openInMemory() : open();

/** Moves from the in-memory first-run database to the encrypted file on disk. */
export function persistDatabase() {
  if (!inMemory) return;
  db.close();
  db = open();
  inMemory = false;
}

/** Schema version of users.db this code expects (number of migrations). */
export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Closes users.db, runs `swapFiles` (which may replace it and the user folders), then reopens
 * it and applies any newer migrations. Used by restore; close user databases first.
 */
export function replaceDatabase(swapFiles: () => void) {
  inMemory = false;
  db.close();
  try {
    swapFiles();
  } finally {
    db = open();
  }
}

/** Runs `fn` inside a transaction on users.db. */
export function accountsTx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
