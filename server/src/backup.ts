import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as tar from 'tar';
import { accountsDbPath, config, userDataRoot } from './config.ts';
import { db, openEncrypted, replaceDatabase, SCHEMA_VERSION } from './db.ts';
import { keyFingerprint, unwrapUserSecret, userKeys } from './crypto.ts';
import { closeAllUserData, USER_SCHEMA_VERSION, userData } from './userdata.ts';
import { assetRelPath } from './store/assets.ts';
import { pageRelPath } from './pagefiles.ts';

// Backup = one .tar.gz of the whole server: a manifest, a consistent snapshot of users.db and of
// every user's database, and every saved page and archived file those snapshots refer to.
// Everything in it is already encrypted (server key for users.db, each user's keys for their
// data), so it's unreadable without ENCRYPTION_KEY. Restore unpacks one into an empty server.
//
//   snaffle-backup.json
//   users.db
//   userdata/<id>/clips.db
//   userdata/<id>/pages/ab/cd/<uuid>.html.gz  (older backups: pages/<uuid>.html.gz, sorted on open)
//   userdata/<id>/assets/ab/cd/<64 hex>

// 3: pages in subfolders (pages/ab/cd/…). 2 (pages all in pages/) is still restored: the pages
// are sorted into subfolders when the user's data is first opened.
const FORMAT = 3;
const MANIFEST = 'snaffle-backup.json';
const ENTRY = [
  /^users\.db$/,
  /^userdata\/\d+\/clips\.db$/,
  /^userdata\/\d+\/pages\/(?:[0-9a-f]{2}\/[0-9a-f]{2}\/)?[0-9a-f-]+\.html\.gz$/,
  /^userdata\/\d+\/assets\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}$/,
];
const TEMP_PREFIX = '.tmp-';

type Manifest = {
  format: number;
  app: 'snaffle';
  created: string;
  schemaVersion: number;
  userSchemaVersion: number;
  users: number;
  /** Identifies the encryption key (not the key itself), to explain a key mismatch on restore. */
  keyFingerprint: string;
};

function tempDir(kind: string) {
  const dir = path.join(config.dataDir, `${TEMP_PREFIX}${kind}-${randomBytes(6).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Removes temp folders left behind by an interrupted backup or restore. */
export function cleanTempDirs() {
  for (const name of fs.readdirSync(config.dataDir)) {
    if (name.startsWith(TEMP_PREFIX)) fs.rmSync(path.join(config.dataDir, name), { recursive: true, force: true });
  }
}

const quote = (p: string) => `'${p.replace(/'/g, "''")}'`;

/** Hard-links (instant, no extra space) or copies a file into the backup folder. */
function addFile(from: string, to: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.linkSync(from, to);
  } catch {
    fs.copyFileSync(from, to);
  }
}

// --- backup ----------------------------------------------------------------------------------

/** Builds a backup and returns it as a stream. Temp files are removed when the stream ends. */
export function createBackup(): { stream: ReadableStream<Uint8Array>; filename: string } {
  const dir = tempDir('backup');
  try {
    // VACUUM INTO writes a consistent, compacted copy even while the server is in use, encrypted
    // with the same key as the original.
    db.exec(`VACUUM INTO ${quote(path.join(dir, 'users.db'))}`);
    const userIds = (db.prepare('SELECT id FROM users ORDER BY id').all() as { id: number }[]).map((r) => r.id);
    const entries = [MANIFEST, 'users.db'];

    for (const id of userIds) {
      const data = userData(id);
      const rel = `userdata/${id}`;
      const snapshotPath = path.join(dir, rel, 'clips.db');
      fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
      data.db.exec(`VACUUM INTO ${quote(snapshotPath)}`);
      entries.push(`${rel}/clips.db`);

      // Only files the snapshot refers to, so the backup is consistent with it.
      const snapshot = openEncrypted(snapshotPath, { readonly: true, key: data.keys.dbKey });
      const pages = (snapshot.prepare('SELECT page_file FROM items WHERE page_file IS NOT NULL').all() as { page_file: string }[]).map(
        (r) => pageRelPath(r.page_file),
      );
      const assets = (snapshot.prepare('SELECT id FROM assets').all() as { id: string }[]).map((r) => assetRelPath(r.id));
      snapshot.close();
      for (const file of [...pages, ...assets]) {
        const from = path.join(data.dir, file);
        if (!fs.existsSync(from)) continue;
        addFile(from, path.join(dir, rel, file));
        entries.push(`${rel}/${file.split(path.sep).join('/')}`);
      }
    }

    const manifest: Manifest = {
      format: FORMAT,
      app: 'snaffle',
      created: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION,
      userSchemaVersion: USER_SCHEMA_VERSION,
      users: userIds.length,
      keyFingerprint: keyFingerprint(),
    };
    fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2));

    const pack = tar.create({ cwd: dir, gzip: true, portable: true }, entries);
    const nodeStream = Readable.from(pack);
    const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
    nodeStream.once('close', cleanup);
    nodeStream.once('error', cleanup);

    const date = manifest.created.slice(0, 10);
    return { stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>, filename: `snaffle-backup-${date}.tar.gz` };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

// --- restore ---------------------------------------------------------------------------------

export class RestoreError extends Error {}

function checkIntegrity(file: string, key: string | undefined, what: string) {
  let check;
  try {
    check = openEncrypted(file, { readonly: true, key });
  } catch {
    throw new RestoreError(`${what} in this backup can't be opened with this server's key.`);
  }
  try {
    const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    if (ok !== 'ok') throw new RestoreError(`${what} in this backup is damaged.`);
    return check;
  } catch (err) {
    check.close();
    if (err instanceof RestoreError) throw err;
    throw new RestoreError(`${what} in this backup can't be read.`);
  }
}

/**
 * Restores a backup uploaded as a stream. Only call on an empty server (no users): it replaces
 * users.db and every user's data.
 */
export async function restoreBackup(body: ReadableStream<Uint8Array>): Promise<{ users: number }> {
  const dir = tempDir('restore');
  try {
    const archive = path.join(dir, 'upload.tar.gz');
    await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), fs.createWriteStream(archive));

    const out = path.join(dir, 'files');
    fs.mkdirSync(out);
    try {
      await tar.extract({
        file: archive,
        cwd: out,
        strict: true,
        // Only the files a backup contains, and only plain files: nothing else is unpacked.
        filter: (p, entry) => {
          const type = 'type' in entry ? entry.type : 'File';
          return type === 'File' && (p === MANIFEST || ENTRY.some((re) => re.test(p)));
        },
      });
    } catch {
      throw new RestoreError("That file isn't a readable backup (expected a Snaffle .tar.gz).");
    }

    let manifest: Manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(out, MANIFEST), 'utf8'));
    } catch {
      throw new RestoreError("That file isn't a Snaffle backup (no manifest found).");
    }
    if (manifest.app !== 'snaffle') throw new RestoreError("That file isn't a Snaffle backup.");
    if (manifest.format === 1) throw new RestoreError('This backup is from the single-user version of Snaffle, which this version can\'t restore.');
    if (manifest.format !== FORMAT && manifest.format !== 2) throw new RestoreError('Unsupported backup format.');
    if (manifest.schemaVersion > SCHEMA_VERSION || manifest.userSchemaVersion > USER_SCHEMA_VERSION) {
      throw new RestoreError('This backup is from a newer version of Snaffle. Update this server first.');
    }
    if (manifest.keyFingerprint !== keyFingerprint()) {
      throw new RestoreError(
        "This backup was encrypted with a different key. Set this server's ENCRYPTION_KEY to the old server's key, restart, and try again.",
      );
    }

    // Check every database opens with this server's key and is intact before touching anything.
    const restoredAccounts = path.join(out, 'users.db');
    if (!fs.existsSync(restoredAccounts)) throw new RestoreError('The backup has no account database in it.');
    const accounts = checkIntegrity(restoredAccounts, undefined, 'The account database');
    let users: { id: number; role: string; data_key: string }[];
    try {
      users = accounts.prepare('SELECT id, role, data_key FROM users').all() as typeof users;
    } finally {
      accounts.close();
    }
    if (!users.some((u) => u.role === 'admin')) throw new RestoreError('The backup has no admin account in it.');
    for (const u of users) {
      const file = path.join(out, 'userdata', String(u.id), 'clips.db');
      if (!fs.existsSync(file)) continue; // never used: created empty on first use
      checkIntegrity(file, userKeys(unwrapUserSecret(u.data_key)).dbKey, `A user's database`).close();
    }

    const restoredData = path.join(out, 'userdata');
    closeAllUserData();
    replaceDatabase(() => {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(accountsDbPath() + suffix, { force: true });
      fs.rmSync(userDataRoot(), { recursive: true, force: true });
      fs.renameSync(restoredAccounts, accountsDbPath());
      if (fs.existsSync(restoredData)) fs.renameSync(restoredData, userDataRoot());
      else fs.mkdirSync(userDataRoot());
    });
    return { users: users.length };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
