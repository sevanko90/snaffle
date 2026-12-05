import fs from 'node:fs';
import path from 'node:path';
import { log } from './log.ts';

// Filesystems where SQLite's file locking is unreliable.
const NETWORK_FS = /^(nfs4?|cifs|smb2?|smbfs|fuse\..*|fuse|9p|afs|ceph|glusterfs|davfs|sshfs|virtiofs|grpcfuse|fakeowner)$/i;

/** Returns the filesystem type of the mount containing `dir`, or null if unknown (non-Linux). */
export function filesystemType(dir: string): string | null {
  let mounts: string;
  try {
    mounts = fs.readFileSync('/proc/mounts', 'utf8');
  } catch {
    return null;
  }
  const target = path.resolve(dir);
  let best: { mountPoint: string; type: string } | null = null;
  for (const line of mounts.split('\n')) {
    const [, rawMount, type] = line.split(' ');
    if (!rawMount || !type) continue;
    const mountPoint = rawMount.replace(/\\040/g, ' ');
    const inside = target === mountPoint || target.startsWith(mountPoint.endsWith('/') ? mountPoint : mountPoint + '/');
    if (inside && (!best || mountPoint.length > best.mountPoint.length)) best = { mountPoint, type };
  }
  return best?.type ?? null;
}

/** Throws if the data directory sits on a network or shared filesystem. */
export function assertLocalFilesystem(dir: string, allowOverride: boolean) {
  const type = filesystemType(dir);
  if (!type || !NETWORK_FS.test(type)) return;
  const message =
    `Data directory ${dir} is on a '${type}' filesystem. SQLite locking is unreliable on network ` +
    `or shared filesystems and the database can be corrupted. Mount a local Docker volume at ` +
    `${dir} instead, or set ALLOW_NETWORK_FS=1 to start anyway.`;
  if (allowOverride) log.warn(`WARNING: ${message}`);
  else throw new Error(message);
}
