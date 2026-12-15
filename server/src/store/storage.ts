import fs from 'node:fs';
import path from 'node:path';
import { current, udb } from '../userdata.ts';
import { pageRelPath } from '../pagefiles.ts';
import { assetPath } from './assets.ts';

// Storage (/storage): how much space each clip and note takes, and how much deleting it would give
// back. Sizes are of the files on disk (gzipped and encrypted), so they add up to what the admin's
// space figures show, not the sizes recorded at upload. Archived files are shared between a
// user's clips (stored once), so an item frees only its page and the files no other item uses.

export type StorageSort = 'largest' | 'oldest';

export type StorageRow = {
  id: number;
  kind: 'clip' | 'note';
  title: string;
  url: string | null;
  icon_asset: string | null;
  created_at: number;
  /** Its saved page and every file it uses, shared or not. */
  size: number;
  /** What deleting it alone would give back: its page and the files only it uses. */
  frees: number;
};

const fileSize = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.size ?? 0;
const pageSize = (file: string | null) => (file ? fileSize(path.join(current().dir, pageRelPath(file))) : 0);

/** Every item with its size and what deleting it frees. Reads the size of each file on disk. */
export function storageRows(sort: StorageSort): StorageRow[] {
  const db = udb();
  const items = db
    .prepare('SELECT id, kind, title, url, icon_asset, created_at, page_file FROM items')
    .all() as (Omit<StorageRow, 'size' | 'frees'> & { page_file: string | null })[];
  const links = db
    .prepare(
      `SELECT ia.item_id, ia.asset_id, u.n FROM (SELECT DISTINCT item_id, asset_id FROM item_assets) ia
       JOIN (SELECT asset_id, count(DISTINCT item_id) AS n FROM item_assets GROUP BY asset_id) u USING (asset_id)`,
    )
    .all() as { item_id: number; asset_id: string; n: number }[];
  const assetSizes = new Map<string, number>();
  const sizeOf = (id: string): number => {
    const known = assetSizes.get(id);
    if (known !== undefined) return known;
    const s = fileSize(assetPath(id));
    assetSizes.set(id, s);
    return s;
  };
  const rows = new Map<number, StorageRow>();
  for (const { page_file, ...item } of items) {
    const page = pageSize(page_file);
    rows.set(item.id, { ...item, size: page, frees: page });
  }
  for (const l of links) {
    const row = rows.get(l.item_id);
    if (!row) continue;
    const s = sizeOf(l.asset_id);
    row.size += s;
    if (l.n === 1) row.frees += s;
  }
  const list = [...rows.values()];
  if (sort === 'oldest') list.sort((a, b) => a.created_at - b.created_at || a.id - b.id);
  else list.sort((a, b) => b.frees - a.frees || b.size - a.size || b.created_at - a.created_at);
  return list;
}

/**
 * What deleting these items together would give back: their pages, and the files that only
 * items among them use (two clips sharing a picture free it only when both go).
 */
export function storageFreedBy(ids: readonly number[]): number {
  if (!ids.length) return 0;
  const db = udb();
  const list = JSON.stringify([...new Set(ids)]);
  const pages = db
    .prepare('SELECT page_file FROM items WHERE id IN (SELECT value FROM json_each(?)) AND page_file IS NOT NULL')
    .all(list) as { page_file: string }[];
  const assets = db
    .prepare(
      `SELECT DISTINCT asset_id FROM item_assets a
       WHERE item_id IN (SELECT value FROM json_each(@ids))
         AND NOT EXISTS (SELECT 1 FROM item_assets b WHERE b.asset_id = a.asset_id AND b.item_id NOT IN (SELECT value FROM json_each(@ids)))`,
    )
    .all({ ids: list }) as { asset_id: string }[];
  return pages.reduce((n, p) => n + pageSize(p.page_file), 0) + assets.reduce((n, a) => n + fileSize(assetPath(a.asset_id)), 0);
}
