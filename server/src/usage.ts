import fs from 'node:fs';
import path from 'node:path';
import { accountsDbPath, config, userDir } from './config.ts';

// Space used, for the admin's dashboard. Measured from file sizes on disk only: nothing here
// opens or reads a user's data.

export type UserUsage = { database: number; pages: number; files: number; total: number };

/** Total size of the files in a folder and its subfolders. */
function folderSize(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += folderSize(p);
    else if (e.isFile()) total += fs.statSync(p, { throwIfNoEntry: false })?.size ?? 0;
  }
  return total;
}

/** A database file plus its write-ahead log and index. */
function databaseSize(file: string): number {
  return ['', '-wal', '-shm'].reduce((sum, s) => sum + (fs.statSync(file + s, { throwIfNoEntry: false })?.size ?? 0), 0);
}

export function userUsage(userId: number): UserUsage {
  const dir = userDir(userId);
  const database = databaseSize(path.join(dir, 'clips.db'));
  const pages = folderSize(path.join(dir, 'pages'));
  const files = folderSize(path.join(dir, 'assets'));
  return { database, pages, files, total: database + pages + files };
}

export const accountsUsage = () => databaseSize(accountsDbPath());

/** Size of the disk the data folder is on, and how much of it is free. */
export function diskUsage(): { size: number; free: number } | null {
  try {
    const s = fs.statfsSync(config.dataDir);
    return { size: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    return null;
  }
}
