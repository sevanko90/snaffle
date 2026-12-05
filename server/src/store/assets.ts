import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { assetsDir } from '../config.ts';
import { assetId, decryptBytes, encryptBytes } from '../crypto.ts';
import { db } from '../db.ts';

// Archived files (images, fonts, ...) referenced by saved pages. Each is stored once, encrypted,
// under its keyed content fingerprint, in subfolders (ab/cd/<id>) so no folder grows huge.

const ID = /^[0-9a-f]{64}$/;
// Text formats compress well; images and fonts are already compressed.
const COMPRESSIBLE = /^(image\/svg\+xml|text\/|application\/(json|xml|javascript))/;

export function assetPath(id: string): string {
  if (!ID.test(id)) throw new Error('Bad asset id');
  return path.join(assetsDir(), id.slice(0, 2), id.slice(2, 4), id);
}

/** Relative path of an asset inside the data folder (used by backups). */
export const assetEntry = (id: string) => `assets/${id.slice(0, 2)}/${id.slice(2, 4)}/${id}`;

/** Stores the file if it's new; returns its id either way. */
export function saveAsset(content: Buffer, mime: string): string {
  const id = assetId(content);
  const exists = db.prepare('SELECT 1 FROM assets WHERE id = ?').get(id);
  const file = assetPath(id);
  if (!exists || !fs.existsSync(file)) {
    const stored = COMPRESSIBLE.test(mime) ? Buffer.concat([Buffer.from('Z'), gzipSync(content)]) : Buffer.concat([Buffer.from('R'), content]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, encryptBytes(stored));
    fs.renameSync(tmp, file);
    db.prepare('INSERT OR IGNORE INTO assets (id, mime, bytes) VALUES (?, ?, ?)').run(id, mime, content.length);
  }
  return id;
}

export function readAsset(id: string): { content: Buffer; mime: string } | null {
  if (!ID.test(id)) return null;
  const row = db.prepare('SELECT mime FROM assets WHERE id = ?').get(id) as { mime: string } | undefined;
  if (!row) return null;
  try {
    const stored = decryptBytes(fs.readFileSync(assetPath(id)));
    const content = stored[0] === 0x5a /* Z */ ? gunzipSync(stored.subarray(1)) : stored.subarray(1);
    return { content, mime: row.mime };
  } catch {
    return null;
  }
}

/** Deletes the given assets if no clip refers to them any more. */
export function deleteUnusedAssets(ids: string[]) {
  const used = db.prepare('SELECT 1 FROM item_assets WHERE asset_id = ? LIMIT 1');
  const del = db.prepare('DELETE FROM assets WHERE id = ?');
  for (const id of new Set(ids)) {
    if (used.get(id)) continue;
    del.run(id);
    fs.rmSync(assetPath(id), { force: true });
  }
}
