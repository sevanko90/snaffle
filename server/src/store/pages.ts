import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { openWith, sealWith } from '../crypto.ts';
import { current } from '../userdata.ts';

// Page snapshots live as files beside the user's database, not inside it: gzipped, then
// encrypted with the user's page key.

const FILE = /^[0-9a-f-]+\.html\.gz$/;

export function savePage(html: string): { file: string; bytes: number } {
  const { pagesDir, keys } = current();
  const file = `${randomUUID()}.html.gz`;
  const data = sealWith(keys.pageKey, gzipSync(html, { level: 6 }));
  const target = path.join(pagesDir, file);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, target);
  return { file, bytes: Buffer.byteLength(html) };
}

export function readPage(file: string): string | null {
  if (!FILE.test(file)) return null;
  const { pagesDir, keys } = current();
  try {
    return gunzipSync(openWith(keys.pageKey, fs.readFileSync(path.join(pagesDir, file)))).toString('utf8');
  } catch {
    return null;
  }
}

export function deletePage(file: string | null | undefined) {
  if (!file || !FILE.test(file)) return;
  fs.rmSync(path.join(current().pagesDir, file), { force: true });
}
