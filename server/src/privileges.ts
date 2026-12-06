// Imported first by each entry point (index.ts, cli.ts). In the published image the server
// starts as root only to sort out the data folder, then runs as that folder's owner, never as
// root. That makes any data folder work:
// - a Docker volume (owned by the image's "node" user): runs as node, as before;
// - a NAS shared folder mounted at /data (Synology, Unraid...): runs as the folder's owner, so
//   the files on the share belong to you;
// - a folder Docker or the NAS created as root: given to node, then runs as node.
// PUID and PGID (as many NAS images use) choose the user instead. Outside the image (development,
// NODE_ENV not "production") nothing changes.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const NODE_USER = 1000;

/** Gives a folder and everything in it to the user, with read and write for them. */
function chownTree(dir: string, uid: number, gid: number) {
  fs.lchownSync(dir, uid, gid);
  fs.chmodSync(dir, fs.statSync(dir).mode | 0o700);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) chownTree(p, uid, gid);
    else if (entry.isFile()) {
      fs.lchownSync(p, uid, gid);
      fs.chmodSync(p, fs.statSync(p).mode | 0o600);
    } else fs.lchownSync(p, uid, gid);
  }
}

function id(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/** Whether the user can create files in the folder (checked by a short process run as them). */
function canWrite(dir: string, uid: number, gid: number): boolean {
  const probe = `require('fs').accessSync(${JSON.stringify(dir)}, require('fs').constants.W_OK | require('fs').constants.X_OK)`;
  return spawnSync(process.execPath, ['-e', probe], { uid, gid, stdio: 'ignore' }).status === 0;
}

const mode = (m: number) => (m & 0o7777).toString(8).padStart(4, '0');

if (process.env.NODE_ENV === 'production' && process.getuid?.() === 0 && process.setuid && process.setgid) {
  const dir = process.env.DATA_DIR ?? path.resolve('data');
  fs.mkdirSync(dir, { recursive: true });
  const owner = fs.statSync(dir);
  const uid = id('PUID') ?? (owner.uid !== 0 ? owner.uid : NODE_USER);
  const gid = id('PGID') ?? (owner.uid !== 0 ? owner.gid : NODE_USER);
  console.log(`Data folder ${dir}: owner ${owner.uid}:${owner.gid}, mode ${mode(owner.mode)}; running as ${uid}:${gid}`);
  // Owned by someone else, or owned by this user but without write permission for them (NAS
  // shared folders can show mode 0000, with access only through the NAS's own ACLs): give it
  // to this user, with read and write for them.
  if (owner.uid !== uid || owner.gid !== gid || !canWrite(dir, uid, gid)) {
    console.log(`Giving the data folder ${dir} to user ${uid}, group ${gid}`);
    try {
      chownTree(dir, uid, gid);
    } catch (err) {
      console.error(`Couldn't change the data folder's owner: ${(err as Error).message}`);
    }
  }
  if (!canWrite(dir, uid, gid)) {
    console.error(
      `User ${uid}:${gid} can't write to ${dir}, even after trying to take it over. If it's a NAS shared ` +
        `folder, give that user read and write permission on it (on Synology: File Station → the folder → ` +
        `Properties → Permission), or set PUID and PGID to a user who has it.`,
    );
  }
  process.setgroups?.([gid]);
  process.setgid(gid);
  process.setuid(uid);
}

// Started as a fixed user (a "user:" line in the compose file, or the platform's setting): it
// can't take the folder over, so say what to do instead of failing on the first file.
if (process.env.NODE_ENV === 'production' && process.getuid && process.getuid() !== 0) {
  const dir = process.env.DATA_DIR ?? path.resolve('data');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
  } catch {
    console.error(
      `Running as user ${process.getuid()}:${process.getgid?.()}, which can't write to ${dir}. Remove any "user:" ` +
        `setting from the compose file (the server starts as root only to take over the data folder, then ` +
        `drops to its owner), or give that user read and write permission on the folder.`,
    );
  }
}
