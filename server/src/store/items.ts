import { urlKey, urlPrefixes } from '../urlkey.ts';
import { tx, udb } from '../userdata.ts';
import { deletePage, savePage } from './pages.ts';
import { deleteUnusedAssets, saveAsset } from './assets.ts';

export type ItemKind = 'clip' | 'note';

export type Item = {
  id: number;
  kind: ItemKind;
  folder_id: number | null;
  title: string;
  note: string;
  url: string | null;
  site_name: string | null;
  byline: string | null;
  excerpt: string | null;
  text: string;
  page_file: string | null;
  page_bytes: number | null;
  host: string | null;
  /** JSON list of {url, reason} for parts of the page that couldn't be archived. */
  missing: string | null;
  /** Archived site icon (an asset id), or null. */
  icon_asset: string | null;
  /** The main picture for the library (an asset id), or null. */
  hero_asset: string | null;
  created_at: number;
  updated_at: number;
};

export type MissingAsset = { url: string; reason: string };

export type ItemSummary = Pick<
  Item,
  'id' | 'kind' | 'folder_id' | 'title' | 'url' | 'site_name' | 'excerpt' | 'note' | 'icon_asset' | 'hero_asset' | 'created_at'
> & {
  folder_name: string | null;
  folder_color: string | null;
  folder_icon: string | null;
  /** Search snippet with matches wrapped in \u0001 ... \u0002 (escape, then highlight). */
  snippet: string | null;
  /** Roughly how many words the whole note has (the summary carries only its start). */
  note_words: number;
};

/** `undefined` = all items, `null` = items in no folder, number = one folder. */
export type FolderFilter = number | null | undefined;

export type SearchOptions = {
  query?: string;
  folder?: FolderFilter;
  kind?: ItemKind;
  limit?: number;
  offset?: number;
};

export const HIGHLIGHT_START = '\u0001';
export const HIGHLIGHT_END = '\u0002';

/**
 * Turns free text into a safe FTS5 query: every word becomes a quoted prefix term, quoted
 * "phrases" stay phrases, and words starting with "-" are excluded.
 */
export function toFtsQuery(input: string): string | null {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const match of input.matchAll(/(-?)"([^"]+)"|(-?)(\S+)/g)) {
    const negate = (match[1] ?? match[3]) === '-';
    const phrase = match[2];
    const word = match[4];
    const raw = (phrase ?? word ?? '').replace(/"/g, '""').trim();
    if (!raw) continue;
    const term = phrase ? `"${raw}"` : `"${raw}"*`;
    (negate ? exclude : include).push(term);
  }
  if (include.length === 0) return null;
  let q = include.join(' AND ');
  if (exclude.length) q = `(${q}) NOT (${exclude.join(' OR ')})`;
  return q;
}

function folderClause(folder: FolderFilter, params: (string | number)[]) {
  if (folder === undefined) return '';
  if (folder === null) return ' AND i.folder_id IS NULL';
  params.push(folder);
  return ' AND i.folder_id = ?';
}

function kindClause(kind: ItemKind | undefined, params: (string | number)[]) {
  if (!kind) return '';
  params.push(kind);
  return ' AND i.kind = ?';
}

/** Roughly how many words a text column holds (spaces, after turning line breaks into spaces and
 * collapsing runs of them). Only used to say how much of a note a list row leaves out. */
const WORDS = (col: string) => {
  let x = `replace(replace(replace(trim(${col}), char(13), ' '), char(10), ' '), char(9), ' ')`;
  for (let i = 0; i < 3; i++) x = `replace(${x}, '  ', ' ')`;
  return `CASE WHEN trim(coalesce(${col}, '')) = '' THEN 0 ELSE length(${x}) - length(replace(${x}, ' ', '')) + 1 END`;
};

const SUMMARY_COLUMNS = `i.id, i.kind, i.folder_id, t.name AS folder_name, t.color AS folder_color, t.icon AS folder_icon, i.title, i.url, i.site_name,
  i.excerpt, substr(i.note, 1, 400) AS note, i.icon_asset, i.hero_asset, i.created_at,
  ${WORDS('i.note')} AS note_words`;

export function searchItems(opts: SearchOptions): { items: ItemSummary[]; hasMore: boolean; total: number } {
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = opts.offset ?? 0;
  const params: (string | number)[] = [];
  const fts = opts.query ? toFtsQuery(opts.query) : null;

  // The same rows are counted (for "Showing 21–40 of 248") and listed.
  let from: string;
  let order: string;
  if (fts) {
    params.push(fts);
    from = `FROM items_fts f
           JOIN items i ON i.id = f.rowid
           LEFT JOIN folders t ON t.id = i.folder_id
           WHERE items_fts MATCH ?`;
    order = ' ORDER BY bm25(items_fts, 10.0, 5.0, 2.0, 1.0)';
  } else {
    from = `FROM items i LEFT JOIN folders t ON t.id = i.folder_id
           WHERE 1 = 1`;
    order = ' ORDER BY i.created_at DESC, i.id DESC';
  }
  from += folderClause(opts.folder, params) + kindClause(opts.kind, params);
  const snippet = fts ? "snippet(items_fts, -1, char(1), char(2), '…', 24)" : 'NULL';
  const sql = `SELECT ${SUMMARY_COLUMNS}, ${snippet} AS snippet ${from}${order} LIMIT ? OFFSET ?`;

  const total = (udb().prepare(`SELECT count(*) AS n ${from}`).get(...params) as { n: number }).n;
  const rows = udb().prepare(sql).all(...params, limit + 1, offset) as ItemSummary[];
  return { items: rows.slice(0, limit), hasMore: rows.length > limit, total };
}

export function countUnfiled(): number {
  return (udb().prepare('SELECT count(*) AS n FROM items WHERE folder_id IS NULL').get() as { n: number }).n;
}

export function countAll(): number {
  return (udb().prepare('SELECT count(*) AS n FROM items').get() as { n: number }).n;
}

export function getItem(id: number): Item | undefined {
  return udb().prepare('SELECT * FROM items WHERE id = ?').get(id) as Item | undefined;
}

export type UploadedAsset = { ref: string; url: string; mime: string; content: Buffer };

export type NewClip = {
  url: string;
  title: string;
  note?: string;
  folderId?: number | null;
  siteName?: string | null;
  byline?: string | null;
  excerpt?: string | null;
  text?: string;
  /** Page snapshot. Archived files appear in it as "snaffle-asset:<ref>" placeholders. */
  html?: string | null;
  assets?: UploadedAsset[];
  missing?: MissingAsset[];
  /** The site's icon: a "snaffle-asset:<ref>" placeholder for one of the assets. */
  icon?: string | null;
  /** The main picture: a "snaffle-asset:<ref>" placeholder for one of the assets. */
  hero?: string | null;
};

/** Placeholders the extension writes into the snapshot for each archived file. */
const PLACEHOLDER = /snaffle-asset:([A-Za-z0-9_-]{1,32})/g;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase() || null;
  } catch {
    return null;
  }
}

export function createClip(clip: NewClip): number {
  // Store archived files first (deduplicated), then point the snapshot at them. Pages are
  // served from /items/<id>/page, so "asset/<id>" resolves to /items/<id>/asset/<id>.
  const byRef = new Map<string, { id: string; url: string }>();
  const isCss = (a: { mime: string }) => /^text\/css\b/i.test(a.mime);
  for (const a of clip.assets ?? []) if (!isCss(a)) byRef.set(a.ref, { id: saveAsset(a.content, a.mime), url: a.url });
  // Stylesheets last: their fonts and images are placeholders too. A stylesheet is served from
  // .../asset/<id>, so the bare id of each file reaches it. Those ids come from the files'
  // contents, so the same stylesheet with the same files is the same file in every clip, and
  // stored once (a CMS's copy of Bootstrap, every page of one shop).
  for (const a of clip.assets ?? []) {
    if (!isCss(a)) continue;
    const css = a.content.toString('utf8').replace(PLACEHOLDER, (_m, ref: string) => byRef.get(ref)?.id ?? 'about:blank');
    byRef.set(a.ref, { id: saveAsset(Buffer.from(css, 'utf8'), a.mime), url: a.url });
  }
  const html = clip.html ? clip.html.replace(PLACEHOLDER, (_m, ref: string) => {
    const asset = byRef.get(ref);
    return asset ? `asset/${asset.id}` : 'about:blank';
  }) : null;

  const iconRef = clip.icon?.match(/^snaffle-asset:([A-Za-z0-9_-]{1,32})$/)?.[1];
  const iconFile = iconRef ? clip.assets?.find((a) => a.ref === iconRef) : undefined;
  const iconAsset = iconFile && /^image\//.test(iconFile.mime) ? (byRef.get(iconFile.ref)?.id ?? null) : null;
  const heroRef = clip.hero?.match(/^snaffle-asset:([A-Za-z0-9_-]{1,32})$/)?.[1];
  const heroFile = heroRef ? clip.assets?.find((a) => a.ref === heroRef) : undefined;
  const heroAsset = heroFile && /^image\//.test(heroFile.mime) ? (byRef.get(heroFile.ref)?.id ?? null) : null;

  const page = html ? savePage(html) : null;
  try {
    return tx(() => {
      const { lastInsertRowid } = udb()
        .prepare(
          `INSERT INTO items (kind, folder_id, title, note, url, host, site_name, byline, excerpt, text, page_file, page_bytes, missing, icon_asset, hero_asset)
           VALUES ('clip', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          clip.folderId ?? null,
          clip.title.trim() || clip.url,
          clip.note?.trim() ?? '',
          clip.url,
          hostOf(clip.url),
          clip.siteName ?? null,
          clip.byline ?? null,
          clip.excerpt ?? null,
          clip.text ?? '',
          page?.file ?? null,
          page?.bytes ?? null,
          clip.missing?.length ? JSON.stringify(clip.missing.slice(0, 500)) : null,
          iconAsset,
          heroAsset,
        );
      const id = Number(lastInsertRowid);
      const link = udb().prepare('INSERT OR IGNORE INTO item_assets (item_id, asset_id, url) VALUES (?, ?, ?)');
      for (const a of byRef.values()) link.run(id, a.id, a.url.slice(0, 4096));
      return id;
    });
  } catch (err) {
    deletePage(page?.file);
    deleteUnusedAssets([...byRef.values()].map((a) => a.id));
    throw err;
  }
}

/** True if the asset belongs to the item (so a page can only load its own files). */
export function itemHasAsset(itemId: number, assetId: string): boolean {
  return !!udb().prepare('SELECT 1 FROM item_assets WHERE item_id = ? AND asset_id = ? LIMIT 1').get(itemId, assetId);
}

export function itemAssetStats(itemId: number): { count: number; bytes: number } {
  return udb()
    .prepare(
      `SELECT count(*) AS count, coalesce(sum(a.bytes), 0) AS bytes
       FROM (SELECT DISTINCT asset_id FROM item_assets WHERE item_id = ?) ia JOIN assets a ON a.id = ia.asset_id`,
    )
    .get(itemId) as { count: number; bytes: number };
}

export function createNote(note: { title: string; note: string; folderId?: number | null }): number {
  const { lastInsertRowid } = udb()
    .prepare(`INSERT INTO items (kind, folder_id, title, note) VALUES ('note', ?, ?, ?)`)
    .run(note.folderId ?? null, note.title.trim() || 'Untitled note', note.note);
  return Number(lastInsertRowid);
}

export function updateItem(id: number, fields: { title: string; note: string }) {
  udb().prepare(`UPDATE items SET title = ?, note = ?, updated_at = unixepoch() WHERE id = ?`).run(
    fields.title.trim() || 'Untitled',
    fields.note,
    id,
  );
}

export function moveItems(ids: number[], folderId: number | null) {
  tx(() => {
    const stmt = udb().prepare('UPDATE items SET folder_id = ?, updated_at = unixepoch() WHERE id = ?');
    for (const id of ids) stmt.run(folderId, id);
  });
}

export function deleteItems(ids: number[]) {
  const files: (string | null)[] = [];
  const assets: string[] = [];
  tx(() => {
    const get = udb().prepare('SELECT page_file FROM items WHERE id = ?');
    const getAssets = udb().prepare('SELECT asset_id FROM item_assets WHERE item_id = ?');
    const del = udb().prepare('DELETE FROM items WHERE id = ?');
    for (const id of ids) {
      const row = get.get(id) as { page_file: string | null } | undefined;
      if (!row) continue;
      files.push(row.page_file);
      for (const a of getAssets.all(id) as { asset_id: string }[]) assets.push(a.asset_id);
      del.run(id); // item_assets rows go with it (ON DELETE CASCADE)
    }
  });
  // Remove files only after the rows are gone, so a failed transaction never orphans a row.
  for (const f of files) deletePage(f);
  deleteUnusedAssets(assets);
}

/**
 * Earlier clips of the same page (see urlkey.ts: ignores tracking parameters, #fragments,
 * http/https, www. and trailing slashes), newest first, with how many there are.
 */
export function findClipsOfUrl(url: string, limit = 5) {
  const key = urlKey(url);
  if (!key) return { count: 0, clips: [] };
  // The url index narrows it to addresses starting with the page's path; keys decide.
  const range = udb().prepare(
    `SELECT i.id, i.url, i.created_at, f.id AS folder_id, f.name AS folder_name, f.color AS folder_color, f.icon AS folder_icon
     FROM items i LEFT JOIN folders f ON f.id = i.folder_id
     WHERE i.kind = 'clip' AND i.url >= ? AND i.url < ?`,
  );
  const seen = new Set<number>();
  const matches: { id: number; created_at: number; folder_id: number | null; folder_name: string | null; folder_color: string | null; folder_icon: string | null }[] = [];
  for (const prefix of urlPrefixes(url)) {
    for (const r of range.all(prefix, `${prefix}\uffff`) as (typeof matches[number] & { url: string })[]) {
      if (seen.has(r.id) || urlKey(r.url) !== key) continue;
      seen.add(r.id);
      matches.push(r);
    }
  }
  matches.sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  return { count: matches.length, clips: matches.slice(0, limit) };
}
