import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { userDir } from './config.ts';
import { unwrapUserSecret, userKeys, type UserKeys } from './crypto.ts';
import { db as accounts, migrate, openForUse, type DB, type Migration } from './db.ts';
import { sortPagesIntoFolders } from './pagefiles.ts';

// Each user's clips, notes and folders live in their own encrypted database, with their saved
// pages and archived files beside it in userdata/<id>/. A request runs "as" one user (see
// runAs): the store modules only ever see that user's database, keys and folders, so one
// user's data can't leak into another's by a missing filter.

/**
 * Removes a column's foreign key from a table's stored definition (for an editsSchema migration):
 * SQLite can't drop a column that has one, nor the key alone. `definition` is the column's text as
 * the table stores it, `plain` the same without the key; only the constraint goes, never the
 * column, or the rows would no longer match the table. Throws if the text isn't found.
 */
function dropForeignKey(db: DB, table: string, definition: string, plain: string) {
  const version = db.pragma('schema_version', { simple: true }) as number;
  db.pragma('writable_schema = ON');
  const { changes } = db
    .prepare(`UPDATE sqlite_schema SET sql = replace(sql, ?, ?) WHERE type = 'table' AND name = ? AND instr(sql, ?) > 0`)
    .run(definition, plain, table, definition);
  db.pragma(`schema_version = ${version + 1}`); // makes SQLite read the edited definition again
  db.pragma('writable_schema = OFF');
  if (changes !== 1) throw new Error(`${table}: no column defined as "${definition}"`);
}

// Each entry runs once, in order. Never edit a released migration: append a new one.
// Project rule: changes are additive and non-breaking. A newer database must still work with the
// previous release's code, so people can roll back: add tables, or columns with defaults; don't
// rename, drop or repurpose anything. A change that can't follow this needs written guidance
// (release notes, README "Upgrading") on how to handle it before it ships.
const MIGRATIONS: Migration[] = [
  `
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
    page_file TEXT,                     -- file name under pages/
    page_bytes INTEGER,
    host TEXT,                          -- hostname without www., for browsing by site
    missing TEXT,                       -- JSON [{url, reason}] of what couldn't be archived
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX items_theme ON items(theme_id, created_at DESC);
  CREATE INDEX items_created ON items(created_at DESC);
  CREATE INDEX items_host ON items(host, created_at DESC);
  CREATE INDEX items_url ON items(url);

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

  -- Archived files (images, fonts...), stored once each by content fingerprint.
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
  `,
  // 2: each theme has a colour and an icon (names from shared/icons.ts).
  `
  ALTER TABLE themes ADD COLUMN color TEXT NOT NULL DEFAULT 'grey';
  ALTER TABLE themes ADD COLUMN icon TEXT NOT NULL DEFAULT 'folder';
  `,
  // 3: themes are renamed folders. The new table and column are copies (same ids), so the previous
  // release still runs on this database, though it won't see changes made after the update.
  // The themes table and items.theme_id are no longer used, and go in a later release.
  `
  CREATE TABLE folders (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'grey',
    icon TEXT NOT NULL DEFAULT 'folder',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  INSERT INTO folders (id, name, description, color, icon, created_at)
    SELECT id, name, description, color, icon, created_at FROM themes;
  ALTER TABLE items ADD COLUMN folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL;
  UPDATE items SET folder_id = theme_id;
  CREATE INDEX items_folder ON items(folder_id, created_at DESC);
  `,
  // 4: the site's icon, archived with the clip (one of its assets). Null for notes and older clips.
  `
  ALTER TABLE items ADD COLUMN icon_asset TEXT;
  `,
  // 5: the clip's main picture (an asset, often a small copy made for the library). Null for notes,
  // older clips and pages without one.
  `
  ALTER TABLE items ADD COLUMN hero_asset TEXT;
  `,
  // 6: an item can be in several folders. item_folders is the list; items.folder_id stays as a copy
  // of the folder the item has been in longest (or null), so the previous release still runs on
  // this database. A clip that release saves into a folder is listed here by the trigger; folder
  // changes it makes are not seen once this release runs again.
  `
  CREATE TABLE item_folders (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (item_id, folder_id)
  ) WITHOUT ROWID;
  CREATE INDEX item_folders_folder ON item_folders(folder_id, item_id);
  INSERT INTO item_folders (item_id, folder_id, added_at)
    SELECT id, folder_id, created_at FROM items WHERE folder_id IS NOT NULL;
  CREATE TRIGGER items_folder_ai AFTER INSERT ON items WHEN new.folder_id IS NOT NULL BEGIN
    INSERT OR IGNORE INTO item_folders (item_id, folder_id) VALUES (new.id, new.folder_id);
  END;
  `,
  // 7: a picture's own size in pixels, for pictures in notes (sized as a share of it). Null for
  // other files and older pictures.
  `
  ALTER TABLE assets ADD COLUMN width INTEGER;
  ALTER TABLE assets ADD COLUMN height INTEGER;
  `,
  // 8: a PDF in a note: its words (for search; a note's items.text is its PDFs' words) and its
  // number of pages. Null for other files.
  `
  ALTER TABLE assets ADD COLUMN text TEXT;
  ALTER TABLE assets ADD COLUMN pages INTEGER;
  `,
  // 9: a clipped PDF (a browser tab showing a PDF): the PDF, one of the clip's assets, shown in
  // place of a saved page. Null for other items.
  `
  ALTER TABLE items ADD COLUMN pdf_asset TEXT;
  `,
  // 10: the themes table and items.theme_id go: unused since 3 (folders), and not read by the
  // previous release either. SQLite can't drop a column with a foreign key, and has no way to drop
  // the key alone, so it is taken out of the table's stored definition first (SQLite's documented
  // way to remove a constraint; no data moves). If the text doesn't match, DROP COLUMN fails and
  // nothing changes. items.folder_id stays: the previous release still keeps it up to date.
  {
    editsSchema: true,
    run: (db) => {
      db.exec('DROP INDEX items_theme');
      dropForeignKey(db, 'items', 'theme_id INTEGER REFERENCES themes(id) ON DELETE SET NULL', 'theme_id INTEGER');
      db.exec('ALTER TABLE items DROP COLUMN theme_id; DROP TABLE themes;');
    },
  },
  // 11: items.folder_id goes: a copy of the item's first folder (item_folders is the list since 6),
  // kept only so Server 0.4.0 and earlier still ran. Rolling back to those no longer works. Its
  // foreign key is removed from the stored definition first, as in 10.
  {
    editsSchema: true,
    run: (db) => {
      db.exec('DROP TRIGGER items_folder_ai; DROP INDEX items_folder;');
      dropForeignKey(db, 'items', 'folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL', 'folder_id INTEGER');
      db.exec('ALTER TABLE items DROP COLUMN folder_id;');
    },
  },
  // 12: shares (a folder or one item, by link; see store/shares.ts). "Shared" isn't a stored flag:
  // a share is live while it isn't revoked or expired. Deleting the folder or item deletes its
  // share. users.db's share_links points each link's token at its row here.
  `
  CREATE TABLE shares (
    id INTEGER PRIMARY KEY,
    folder_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
    item_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,         -- the link's secret, so the owner can copy the link again
    title TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    allow_comments INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER,
    revoked_at INTEGER,
    last_opened_at INTEGER,
    comments_seen_at INTEGER,
    CHECK ((folder_id IS NULL) <> (item_id IS NULL))
  );
  CREATE INDEX shares_folder ON shares(folder_id) WHERE folder_id IS NOT NULL;
  CREATE INDEX shares_item ON shares(item_id) WHERE item_id IS NOT NULL;
  `,
  // 13: email in (see mailin/): the one mailbox Snaffle reads for this user, and the messages
  // already saved from it. folder_id isn't a foreign key (a deleted folder just means "No folder").
  `
  CREATE TABLE mail_in (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    host TEXT NOT NULL DEFAULT '',
    port INTEGER NOT NULL DEFAULT 993,
    username TEXT NOT NULL DEFAULT '',
    password TEXT NOT NULL DEFAULT '',  -- sealed with the user's mail key (crypto.ts), base64
    address_mode TEXT NOT NULL DEFAULT 'alias' CHECK (address_mode IN ('alias', 'own')),
    base_address TEXT NOT NULL DEFAULT '',
    alias_tag TEXT NOT NULL DEFAULT '',
    own_address TEXT NOT NULL DEFAULT '',
    allowed_senders TEXT NOT NULL DEFAULT '',  -- one address or @domain a line
    folder_id INTEGER,
    since_at INTEGER,                   -- mail that arrived before this is never read
    uid_validity TEXT,
    last_uid INTEGER NOT NULL DEFAULT 0,
    last_saved_at INTEGER,
    last_saved_title TEXT,
    last_error TEXT,
    last_error_at INTEGER,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE mail_in_saved (
    message_id TEXT PRIMARY KEY,
    item_id INTEGER,
    saved_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  `,
];

/** For tests: the user database migrations, in order. */
export const USER_MIGRATIONS: readonly Migration[] = MIGRATIONS;

/** Schema version of a user database this code expects. */
export const USER_SCHEMA_VERSION = MIGRATIONS.length;

export type UserData = {
  userId: number;
  db: DB;
  dir: string;
  pagesDir: string;
  assetsDir: string;
  keys: UserKeys;
};

const openData = new Map<number, UserData>();
const storage = new AsyncLocalStorage<UserData>();

/** The user's stored secret, unwrapped. */
export function userSecret(userId: number): string {
  const row = accounts.prepare('SELECT data_key FROM users WHERE id = ?').get(userId) as { data_key: string } | undefined;
  if (!row) throw new Error(`No user ${userId}`);
  return unwrapUserSecret(row.data_key);
}

export const userDbPath = (userId: number) => path.join(userDir(userId), 'clips.db');

/** Opens (and creates, on first use) a user's data. Kept open for the life of the server. */
export function userData(userId: number): UserData {
  const existing = openData.get(userId);
  if (existing) return existing;
  const keys = userKeys(userSecret(userId));
  const dir = userDir(userId);
  const data: UserData = {
    userId,
    dir,
    pagesDir: path.join(dir, 'pages'),
    assetsDir: path.join(dir, 'assets'),
    keys,
    db: undefined as unknown as DB,
  };
  fs.mkdirSync(data.pagesDir, { recursive: true });
  fs.mkdirSync(data.assetsDir, { recursive: true });
  const moved = sortPagesIntoFolders(dir);
  if (moved) console.log(`User ${userId}'s data: moved ${moved} saved pages into subfolders.`);
  data.db = openForUse(userDbPath(userId), keys.dbKey);
  migrate(data.db, MIGRATIONS, `User ${userId}'s data`);
  openData.set(userId, data);
  return data;
}

/** Runs `fn` as the given user: store functions called inside it use that user's data. */
export function runAs<T>(userId: number, fn: () => T): T {
  return storage.run(userData(userId), fn);
}

/** The data of the user the current request runs as. */
export function current(): UserData {
  const data = storage.getStore();
  if (!data) throw new Error('No user context: wrap the call in runAs()');
  return data;
}

/** The current user's database. */
export const udb = () => current().db;

/** Runs `fn` inside a transaction on the current user's database. */
export function tx<T>(fn: () => T): T {
  const db = udb();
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

export function closeUserData(userId: number) {
  const data = openData.get(userId);
  if (!data) return;
  openData.delete(userId);
  data.db.close();
}

export function closeAllUserData() {
  for (const id of [...openData.keys()]) closeUserData(id);
}

/** Permanently deletes a user's clips, notes, folders and files. */
export function deleteUserData(userId: number) {
  closeUserData(userId);
  fs.rmSync(userDir(userId), { recursive: true, force: true });
}

// --- compacting -------------------------------------------------------------------------------
// Deleting clips leaves empty pages inside a user's database file: SQLite reuses them for new
// rows but never gives them back to the disk until the file is rebuilt (VACUUM). The admin page
// shows how much is empty and can compact. Only the file's own bookkeeping is read, no clips.

/** Empty space inside a user's database file, and the size of its write-ahead log, in bytes. */
export function databaseSpace(userId: number): { empty: number; journal: number } {
  const { db } = userData(userId);
  const pageSize = Number(db.pragma('page_size', { simple: true }));
  const free = Number(db.pragma('freelist_count', { simple: true }));
  const journal = fs.statSync(`${userDbPath(userId)}-wal`, { throwIfNoEntry: false })?.size ?? 0;
  return { empty: pageSize * free, journal };
}

/** Rebuilds a user's database file without its empty space, and trims its write-ahead log. */
export function compactDatabase(userId: number) {
  const { db } = userData(userId);
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.exec('VACUUM');
  db.pragma('wal_checkpoint(TRUNCATE)');
}
