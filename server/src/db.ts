import fs from 'node:fs';
import Database from 'better-sqlite3-multiple-ciphers';
import { assetsDir, config, dbPath, pagesDir } from './config.ts';
import { assertLocalFilesystem } from './fscheck.ts';
import { assertEncryptionKey, keySource, resolveEncryptionKey, unlockDatabase } from './crypto.ts';

export type DB = Database.Database;

// Each entry runs once, in order. Never edit a released migration: append a new one.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    webauthn_user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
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

  CREATE TABLE themes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('clip', 'note')),
    theme_id INTEGER REFERENCES themes(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    url TEXT,
    site_name TEXT,
    byline TEXT,
    excerpt TEXT,
    text TEXT NOT NULL DEFAULT '',      -- readable text of the page, for search
    page_file TEXT,                     -- file name under /data/pages
    page_bytes INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX items_theme ON items(theme_id, created_at DESC);
  CREATE INDEX items_created ON items(created_at DESC);

  CREATE VIRTUAL TABLE items_fts USING fts5(
    title, note, url, text,
    content='items', content_rowid='id',
    tokenize='porter unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER items_ai AFTER INSERT ON items BEGIN
    INSERT INTO items_fts(rowid, title, note, url, text)
    VALUES (new.id, new.title, new.note, coalesce(new.url, ''), new.text);
  END;
  CREATE TRIGGER items_ad AFTER DELETE ON items BEGIN
    INSERT INTO items_fts(items_fts, rowid, title, note, url, text)
    VALUES ('delete', old.id, old.title, old.note, coalesce(old.url, ''), old.text);
  END;
  CREATE TRIGGER items_au AFTER UPDATE OF title, note, url, text ON items BEGIN
    INSERT INTO items_fts(items_fts, rowid, title, note, url, text)
    VALUES ('delete', old.id, old.title, old.note, coalesce(old.url, ''), old.text);
    INSERT INTO items_fts(rowid, title, note, url, text)
    VALUES (new.id, new.title, new.note, coalesce(new.url, ''), new.text);
  END;
  `,
  // 2: archived files (images, fonts...) stored once by content fingerprint; what couldn't be
  // archived; hostname for browsing by site.
  `
  CREATE TABLE assets (
    id TEXT PRIMARY KEY,                -- keyed fingerprint of the content (see crypto.ts)
    mime TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE item_assets (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL REFERENCES assets(id),
    url TEXT NOT NULL,                  -- where it came from
    PRIMARY KEY (item_id, url)
  );
  CREATE INDEX item_assets_asset ON item_assets(asset_id);
  ALTER TABLE items ADD COLUMN host TEXT;
  ALTER TABLE items ADD COLUMN missing TEXT;  -- JSON [{url, reason}] of what couldn't be archived
  CREATE INDEX items_host ON items(host, created_at DESC);
  CREATE INDEX items_url ON items(url);
  `,
];

function migrate(db: DB) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]!);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

/** Creates the data folders and refuses network filesystems. Runs at startup, before setup. */
function prepareDataDir() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(pagesDir(), { recursive: true });
  fs.mkdirSync(assetsDir(), { recursive: true });
  assertLocalFilesystem(config.dataDir, config.allowNetworkFs);
}

function open(): DB {
  assertEncryptionKey();
  prepareDataDir();

  const db = openEncrypted(dbPath());
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY; -- no unencrypted temp files on disk
  `);
  migrate(db);
  return db;
}

/** Opens an encrypted database file (created encrypted if new). Throws on a wrong key. */
export function openEncrypted(file: string, options: { readonly?: boolean } = {}): DB {
  const db = new Database(file, { readonly: options.readonly ?? false });
  try {
    unlockDatabase(db, file);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

/**
 * First run with a generated key: keep the database in memory until the first account is
 * created, so nothing is written to disk under a key the owner hasn't seen yet. If the server
 * restarts before then, setup simply starts again with a new key.
 */
function openInMemory(): DB {
  const db = new Database(':memory:');
  migrate(db);
  return db;
}

prepareDataDir();
resolveEncryptionKey();
let inMemory = keySource === 'generated' && !fs.existsSync(dbPath());

// `let` so a restore can swap in a new database file; ES module imports see the new value.
export let db = inMemory ? openInMemory() : open();

/** Moves from the in-memory first-run database to the encrypted file on disk. */
export function persistDatabase() {
  if (!inMemory) return;
  db.close();
  db = open();
  inMemory = false;
}

/** Schema version this code expects (number of migrations). */
export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Closes the database, runs `swapFiles` (which may replace clips.db), then reopens it and
 * applies any newer migrations. Used by restore.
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

/** Runs `fn` inside a transaction. */
export function tx<T>(fn: () => T): T {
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
