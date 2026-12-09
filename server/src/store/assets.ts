import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { assetId, openWith, sealWith } from '../crypto.ts';
import { current, udb } from '../userdata.ts';

// Archived files (images, fonts, ...) referenced by saved pages. Each is stored once per user,
// encrypted, under its keyed content fingerprint, in subfolders (ab/cd/<id>) so no folder
// grows huge.

const ID = /^[0-9a-f]{64}$/;
// Text formats compress well; images and fonts are already compressed.
const COMPRESSIBLE = /^(image\/svg\+xml|text\/|application\/(json|xml|javascript))/;

/** Path of an asset inside a user's folder (used by backups too). */
export function assetRelPath(id: string): string {
  if (!ID.test(id)) throw new Error('Bad asset id');
  return path.join('assets', id.slice(0, 2), id.slice(2, 4), id);
}

export const assetPath = (id: string) => path.join(current().dir, assetRelPath(id));

/** Stores the file if it's new; returns its id either way. */
export function saveAsset(content: Buffer, mime: string): string {
  const id = assetId(current().keys.assetIdKey, content);
  const exists = udb().prepare('SELECT 1 FROM assets WHERE id = ?').get(id);
  const file = assetPath(id);
  if (!exists || !fs.existsSync(file)) {
    const stored = COMPRESSIBLE.test(mime) ? Buffer.concat([Buffer.from('Z'), gzipSync(content)]) : Buffer.concat([Buffer.from('R'), content]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, sealWith(current().keys.pageKey, stored));
    fs.renameSync(tmp, file);
    udb().prepare('INSERT OR IGNORE INTO assets (id, mime, bytes) VALUES (?, ?, ?)').run(id, mime, content.length);
  }
  return id;
}

export function readAsset(id: string): { content: Buffer; mime: string } | null {
  if (!ID.test(id)) return null;
  const row = udb().prepare('SELECT mime FROM assets WHERE id = ?').get(id) as { mime: string } | undefined;
  if (!row) return null;
  try {
    const stored = openWith(current().keys.pageKey, fs.readFileSync(assetPath(id)));
    const content = stored[0] === 0x5a /* Z */ ? gunzipSync(stored.subarray(1)) : stored.subarray(1);
    return { content, mime: row.mime };
  } catch {
    return null;
  }
}

/** Deletes the given assets if no clip refers to them any more. */
export function deleteUnusedAssets(ids: string[]) {
  const used = udb().prepare('SELECT 1 FROM item_assets WHERE asset_id = ? LIMIT 1');
  const del = udb().prepare('DELETE FROM assets WHERE id = ?');
  for (const id of new Set(ids)) {
    if (used.get(id)) continue;
    del.run(id);
    fs.rmSync(assetPath(id), { force: true });
  }
}

/**
 * A picture added to a note while editing is stored straight away but belongs to nothing until
 * the note is saved. Marks it new (so a sweep leaves it alone for a day), and deletes files that
 * have belonged to nothing for longer than that: pictures in notes that were never saved.
 */
export function holdUnsavedAsset(id: string) {
  udb()
    .prepare('UPDATE assets SET created_at = unixepoch() WHERE id = ? AND NOT EXISTS (SELECT 1 FROM item_assets WHERE asset_id = ?)')
    .run(id, id);
}

export function sweepUnsavedAssets(maxAgeSeconds = 86400) {
  const ids = udb()
    .prepare(
      `SELECT id FROM assets a WHERE a.created_at < unixepoch() - ?
       AND NOT EXISTS (SELECT 1 FROM item_assets WHERE asset_id = a.id)`,
    )
    .all(maxAgeSeconds) as { id: string }[];
  deleteUnusedAssets(ids.map((r) => r.id));
}

/** A picture's size in pixels, from its header (PNG, JPEG, GIF, WebP); null if it can't tell. */
export function pictureSize(b: Buffer): { width: number; height: number } | null {
  try {
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (b.length >= 10 && b.toString('latin1', 0, 4) === 'GIF8') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b.length >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const kind = b.toString('latin1', 12, 16);
      if (kind === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
      return null;
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      // JPEG: walk the segments to the first start-of-frame.
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1]!;
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch {
    // A truncated header: no size.
  }
  return null;
}

/** Records a picture's size (pictures in notes are sized as a share of it). */
export function setPictureSize(id: string, size: { width: number; height: number } | null) {
  if (!size || !size.width || !size.height) return;
  udb().prepare('UPDATE assets SET width = ?, height = ? WHERE id = ?').run(size.width, size.height, id);
}

/** Widths of the given pictures, for sizing them in a note. */
/** What a note shows about its files: type, size, a picture's width, a PDF's pages. */
export type NoteFile = { mime: string; bytes: number; width: number | null; pages: number | null };

export function noteFiles(ids: string[]): Map<string, NoteFile> {
  const out = new Map<string, NoteFile>();
  const get = udb().prepare('SELECT mime, bytes, width, pages FROM assets WHERE id = ?');
  for (const id of new Set(ids)) {
    const row = get.get(id) as NoteFile | undefined;
    if (row) out.set(id, row);
  }
  return out;
}

/** A PDF's words and pages, read when it's added (pdftext.ts). */
export function setPdfText(id: string, text: string, pages: number) {
  udb().prepare('UPDATE assets SET text = ?, pages = ? WHERE id = ?').run(text, pages, id);
}
