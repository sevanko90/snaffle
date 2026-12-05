import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as tar from 'tar';
import { assetsDir, config, dbPath, pagesDir } from './config.ts';
import { assetEntry, assetPath } from './store/assets.ts';
import { db, openEncrypted, replaceDatabase, SCHEMA_VERSION } from './db.ts';
import { keyFingerprint } from './crypto.ts';

// Backup = one .tar.gz holding a manifest, a consistent snapshot of the database, and every
// saved page the snapshot refers to. Restore unpacks one into an empty server.

const FORMAT = 1;
const MANIFEST = 'snaffle-backup.json';
const PAGE_ENTRY = /^pages\/[0-9a-f-]+\.html\.gz$/;
const ASSET_ENTRY = /^assets\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{64}$/;
const TEMP_PREFIX = '.tmp-';

type Manifest = {
  format: number;
  app: 'snaffle';
  created: string;
  schemaVersion: number;
  items: number;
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

// --- backup ----------------------------------------------------------------------------------

/** Builds a backup and returns it as a stream. Temp files are removed when the stream ends. */
export function createBackup(): { stream: ReadableStream<Uint8Array>; filename: string } {
  const dir = tempDir('backup');
  try {
    // VACUUM INTO writes a consistent, compacted copy even while the server is in use. The copy
    // is encrypted with the same key, and saved pages are already encrypted, so the whole
    // backup is unreadable without ENCRYPTION_KEY.
    const snapshotPath = path.join(dir, 'clips.db');
    db.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`);

    const snapshot = openEncrypted(snapshotPath, { readonly: true });
    const files = (snapshot.prepare('SELECT page_file FROM items WHERE page_file IS NOT NULL').all() as {
      page_file: string;
    }[]).map((r) => r.page_file);
    const items = (snapshot.prepare('SELECT count(*) AS n FROM items').get() as { n: number }).n;
    const assetIds = (snapshot.prepare('SELECT id FROM assets').all() as { id: string }[]).map((r) => r.id);
    snapshot.close();

    // Hard-link the pages into the temp folder (instant, no extra space) so one tar call with
    // one working directory can pack everything. Copy if the filesystem can't hard-link.
    fs.mkdirSync(path.join(dir, 'pages'));
    const entries = [MANIFEST, 'clips.db'];
    for (const file of files) {
      const from = path.join(pagesDir(), file);
      const to = path.join(dir, 'pages', file);
      if (!fs.existsSync(from)) continue;
      try {
        fs.linkSync(from, to);
      } catch {
        fs.copyFileSync(from, to);
      }
      entries.push(`pages/${file}`);
    }

    for (const id of assetIds) {
      const from = assetPath(id);
      if (!fs.existsSync(from)) continue;
      const entry = assetEntry(id);
      const to = path.join(dir, entry);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      try {
        fs.linkSync(from, to);
      } catch {
        fs.copyFileSync(from, to);
      }
      entries.push(entry);
    }

    const manifest: Manifest = {
      format: FORMAT,
      app: 'snaffle',
      created: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION,
      items,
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

/**
 * Restores a backup uploaded as a stream. Only call on an empty server (no users): it replaces
 * the database and adds the backup's pages.
 */
export async function restoreBackup(body: ReadableStream<Uint8Array>): Promise<{ items: number }> {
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
          return type === 'File' && (p === MANIFEST || p === 'clips.db' || PAGE_ENTRY.test(p) || ASSET_ENTRY.test(p));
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
    if (manifest.app !== 'snaffle' || manifest.format !== FORMAT) throw new RestoreError('Unsupported backup format.');
    if (manifest.schemaVersion > SCHEMA_VERSION) {
      throw new RestoreError('This backup is from a newer version of Snaffle. Update this server first.');
    }

    if (manifest.keyFingerprint !== keyFingerprint()) {
      throw new RestoreError(
        "This backup was encrypted with a different key. Set this server's ENCRYPTION_KEY to the old server's key, restart, and try again.",
      );
    }

    const restoredDb = path.join(out, 'clips.db');
    if (!fs.existsSync(restoredDb)) throw new RestoreError('The backup has no database in it.');
    let check;
    try {
      check = openEncrypted(restoredDb, { readonly: true });
    } catch {
      throw new RestoreError("The database in this backup can't be opened with this server's key.");
    }
    try {
      const ok = (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
      if (ok !== 'ok') throw new RestoreError('The database in this backup is damaged.');
      const users = (check.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n;
      if (users === 0) throw new RestoreError('The backup has no user account in it.');
    } catch (err) {
      if (err instanceof RestoreError) throw err;
      throw new RestoreError("The database in this backup can't be read.");
    } finally {
      check.close();
    }

    const restoredPages = path.join(out, 'pages');
    const restoredAssets = path.join(out, 'assets');
    replaceDatabase(() => {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath() + suffix, { force: true });
      fs.renameSync(restoredDb, dbPath());
      if (fs.existsSync(restoredPages)) {
        for (const file of fs.readdirSync(restoredPages)) {
          fs.renameSync(path.join(restoredPages, file), path.join(pagesDir(), file));
        }
      }
      if (fs.existsSync(restoredAssets)) {
        for (const rel of fs.readdirSync(restoredAssets, { recursive: true }) as string[]) {
          const from = path.join(restoredAssets, rel);
          if (!fs.statSync(from).isFile()) continue;
          const to = path.join(assetsDir(), rel);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.renameSync(from, to);
        }
      }
    });
    return { items: manifest.items };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
