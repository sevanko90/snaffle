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

const NODE_USER = 1000;

function chownTree(dir: string, uid: number, gid: number) {
  fs.lchownSync(dir, uid, gid);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) chownTree(p, uid, gid);
    else fs.lchownSync(p, uid, gid);
  }
}

function id(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

if (process.env.NODE_ENV === 'production' && process.getuid?.() === 0 && process.setuid && process.setgid) {
  const dir = process.env.DATA_DIR ?? path.resolve('data');
  fs.mkdirSync(dir, { recursive: true });
  const owner = fs.statSync(dir);
  const uid = id('PUID') ?? (owner.uid !== 0 ? owner.uid : NODE_USER);
  const gid = id('PGID') ?? (owner.uid !== 0 ? owner.gid : NODE_USER);
  if (owner.uid !== uid || owner.gid !== gid) {
    console.log(`Giving the data folder ${dir} to user ${uid}, group ${gid}`);
    chownTree(dir, uid, gid);
  }
  process.setgroups?.([gid]);
  process.setgid(gid);
  process.setuid(uid);
}
