import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pagesDir } from '../config.ts';
import { decryptBytes, encryptBytes } from '../crypto.ts';

// Page snapshots live as files beside the database, not inside it: gzipped, then encrypted.

export function savePage(html: string): { file: string; bytes: number } {
  const file = `${randomUUID()}.html.gz`;
  const data = encryptBytes(gzipSync(html, { level: 6 }));
  const target = path.join(pagesDir(), file);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, target);
  return { file, bytes: Buffer.byteLength(html) };
}

export function readPage(file: string): string | null {
  if (!/^[0-9a-f-]+\.html\.gz$/.test(file)) return null;
  try {
    return gunzipSync(decryptBytes(fs.readFileSync(path.join(pagesDir(), file)))).toString('utf8');
  } catch {
    return null;
  }
}

export function deletePage(file: string | null | undefined) {
  if (!file || !/^[0-9a-f-]+\.html\.gz$/.test(file)) return;
  fs.rmSync(path.join(pagesDir(), file), { force: true });
}
