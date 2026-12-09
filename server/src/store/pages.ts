import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { openWith, sealWith } from '../crypto.ts';
import { current } from '../userdata.ts';
import { PAGE_FILE, pageRelPath } from '../pagefiles.ts';

// Page snapshots live as files beside the user's database, not inside it: gzipped, then
// encrypted with the user's page key, in subfolders (see pagefiles.ts).

const pagePath = (file: string) => path.join(current().dir, pageRelPath(file));

export function savePage(html: string): { file: string; bytes: number } {
  const { keys } = current();
  const file = `${randomUUID()}.html.gz`;
  const data = sealWith(keys.pageKey, gzipSync(html, { level: 6 }));
  const target = pagePath(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, target);
  return { file, bytes: Buffer.byteLength(html) };
}

export function readPage(file: string): string | null {
  if (!PAGE_FILE.test(file)) return null;
  try {
    return gunzipSync(openWith(current().keys.pageKey, fs.readFileSync(pagePath(file)))).toString('utf8');
  } catch {
    return null;
  }
}

export function deletePage(file: string | null | undefined) {
  if (!file || !PAGE_FILE.test(file)) return;
  fs.rmSync(pagePath(file), { force: true });
}
