import { urlKey, urlPrefixes } from '../urlkey.ts';
import { tx, udb } from '../userdata.ts';
import { deletePage, savePage } from './pages.ts';
import { deleteUnusedAssets, saveAsset } from './assets.ts';

export type ItemKind = 'clip' | 'note';

export type Item = {
  id: number;
  kind: ItemKind;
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
  /** A clipped PDF (an asset id), shown in place of a saved page; null otherwise. Missing on
   * databases before migration 9 is never seen: migrations run on open. */
  pdf_asset: string | null;
  created_at: number;
  updated_at: number;
};

export type MissingAsset = { url: string; reason: string };

/** A bookmark: a clip of only the address (and title, note, folders, site icon), with no saved
 * page, readable text or PDF. Saved by the extension's "Clip bookmark" or New note with a web
 * address; not a kind of its own, so older releases show it as a clip. */
export const isBookmark = (item: Pick<Item, 'kind' | 'page_file' | 'pdf_asset' | 'text'>) =>
  item.kind === 'clip' && !item.page_file && !item.pdf_asset && !item.text;


/** A folder as an item shows it. */
export type FolderRef = { id: number; name: string; color: string; icon: string };

export type ItemSummary = Pick<
  Item,
  'id' | 'kind' | 'title' | 'url' | 'site_name' | 'excerpt' | 'note' | 'icon_asset' | 'hero_asset' | 'created_at'
> & {
  /** The item's folders, the one it has been in longest first. */
  folders: FolderRef[];
  /** Search snippet with matches wrapped in \u0001 ... \u0002 (escape, then highlight). */
  snippet: string | null;
  /** Roughly how many words the whole note has (the summary carries only its start). */
  note_words: number;
  /** 1 for a bookmark (see isBookmark); missing where a list doesn't say. */
  bookmark?: number;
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
  if (folder === null) return ' AND NOT EXISTS (SELECT 1 FROM item_folders x WHERE x.item_id = i.id)';
  params.push(folder);
  return ' AND i.id IN (SELECT item_id FROM item_folders WHERE folder_id = ?)';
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

/** An item's folders as JSON, in the order FOLDER_ORDER gives (read with parseFolders). */
const FOLDERS_JSON = (itemId: string) => `(SELECT json_group_array(json_object('id', id, 'name', name, 'color', color, 'icon', icon))
  FROM (SELECT f.id, f.name, f.color, f.icon FROM item_folders x JOIN folders f ON f.id = x.folder_id
        WHERE x.item_id = ${itemId} ORDER BY x.added_at, x.folder_id))`;

const parseFolders = (json: string | null): FolderRef[] => (json ? (JSON.parse(json) as FolderRef[]) : []);

const SUMMARY_COLUMNS = `i.id, i.kind, ${FOLDERS_JSON('i.id')} AS folders, i.title, i.url, i.site_name,
  i.excerpt, substr(i.note, 1, 400) AS note, i.icon_asset, i.hero_asset, i.created_at,
  ${WORDS('i.note')} AS note_words,
  (i.kind = 'clip' AND i.page_file IS NULL AND i.pdf_asset IS NULL AND coalesce(i.text, '') = '') AS bookmark`;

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
           WHERE items_fts MATCH ?`;
    order = ' ORDER BY bm25(items_fts, 10.0, 5.0, 2.0, 1.0)';
  } else {
    from = `FROM items i WHERE 1 = 1`;
    order = ' ORDER BY i.created_at DESC, i.id DESC';
  }
  from += folderClause(opts.folder, params) + kindClause(opts.kind, params);
  const snippet = fts ? "snippet(items_fts, -1, char(1), char(2), '…', 24)" : 'NULL';
  const sql = `SELECT ${SUMMARY_COLUMNS}, ${snippet} AS snippet ${from}${order} LIMIT ? OFFSET ?`;

  const total = (udb().prepare(`SELECT count(*) AS n ${from}`).get(...params) as { n: number }).n;
  const rows = udb().prepare(sql).all(...params, limit + 1, offset) as (Omit<ItemSummary, 'folders'> & { folders: string })[];
  const items = rows.slice(0, limit).map((r) => ({ ...r, folders: parseFolders(r.folders) }));
  return { items, hasMore: rows.length > limit, total };
}

export function countUnfiled(): number {
  return (
    udb().prepare('SELECT count(*) AS n FROM items i WHERE NOT EXISTS (SELECT 1 FROM item_folders x WHERE x.item_id = i.id)').get() as { n: number }
  ).n;
}

export function countAll(): number {
  return (udb().prepare('SELECT count(*) AS n FROM items').get() as { n: number }).n;
}

export function getItem(id: number): Item | undefined {
  return udb().prepare('SELECT * FROM items WHERE id = ?').get(id) as Item | undefined;
}

/** The item's folders, the one it has been in longest first. */
export function itemFolders(id: number): FolderRef[] {
  return parseFolders((udb().prepare(`SELECT ${FOLDERS_JSON('?')} AS j`).get(id) as { j: string }).j);
}

/** The ids that name folders, without repeats, in the order given. */
function existingFolders(ids: readonly (number | null | undefined)[]): number[] {
  const has = udb().prepare('SELECT 1 FROM folders WHERE id = ?');
  return [...new Set(ids)].filter((id): id is number => typeof id === 'number' && !!has.get(id));
}

function linkFolders(itemId: number, folderIds: readonly number[]) {
  // One after another, so the order chosen is the order kept (added_at is in whole seconds).
  const now = Math.floor(Date.now() / 1000);
  const add = udb().prepare('INSERT OR IGNORE INTO item_folders (item_id, folder_id, added_at) VALUES (?, ?, ?)');
  folderIds.forEach((f, n) => add.run(itemId, f, now + n));
}

/** Puts an item in exactly these folders (none: "No folder"). Folders it stays in keep their place. */
export function setItemFolders(id: number, folderIds: readonly number[]) {
  const keep = existingFolders(folderIds);
  tx(() => {
    const current = (udb().prepare('SELECT folder_id FROM item_folders WHERE item_id = ?').all(id) as { folder_id: number }[]).map((r) => r.folder_id);
    const drop = udb().prepare('DELETE FROM item_folders WHERE item_id = ? AND folder_id = ?');
    for (const f of current) if (!keep.includes(f)) drop.run(id, f);
    linkFolders(id, keep.filter((f) => !current.includes(f)));
    udb().prepare('UPDATE items SET updated_at = unixepoch() WHERE id = ?').run(id);
  });
}

/** Adds the items to a folder (they keep their other folders). */
export function addToFolder(ids: readonly number[], folderId: number) {
  if (!existingFolders([folderId]).length) return;
  tx(() => {
    for (const id of ids) if (getItem(id)) linkFolders(id, [folderId]);
  });
}

/** Takes the items out of a folder (they keep their other folders). */
export function removeFromFolder(ids: readonly number[], folderId: number) {
  tx(() => {
    const drop = udb().prepare('DELETE FROM item_folders WHERE item_id = ? AND folder_id = ?');
    for (const id of ids) drop.run(id, folderId);
  });
}

/** For "Remove from folder": the folders the items are in, with how many of them each holds. */
export function foldersOfItems(ids: readonly number[]): (FolderRef & { count: number })[] {
  if (!ids.length) return [];
  return udb()
    .prepare(
      `SELECT f.id, f.name, f.color, f.icon, count(*) AS count
       FROM item_folders x JOIN folders f ON f.id = x.folder_id
       WHERE x.item_id IN (SELECT value FROM json_each(?))
       GROUP BY f.id ORDER BY f.name COLLATE NOCASE`,
    )
    .all(JSON.stringify(ids)) as (FolderRef & { count: number })[];
}

export type UploadedAsset = { ref: string; url: string; mime: string; content: Buffer };

export type NewClip = {
  url: string;
  title: string;
  note?: string;
  folderIds?: number[];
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
  /** A clipped PDF: the ref of the asset that is the PDF (no html). */
  pdf?: string | null;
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

  const pdfAsset = clip.pdf ? (byRef.get(clip.pdf)?.id ?? null) : null;

  const page = html ? savePage(html) : null;
  try {
    return tx(() => {
      const folderIds = existingFolders(clip.folderIds ?? []);
      const { lastInsertRowid } = udb()
        .prepare(
          `INSERT INTO items (kind, title, note, url, host, site_name, byline, excerpt, text, page_file, page_bytes, missing, icon_asset, hero_asset, pdf_asset)
           VALUES ('clip', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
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
          pdfAsset,
        );
      const id = Number(lastInsertRowid);
      linkFolders(id, folderIds);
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

export function createNote(note: { title: string; note: string; folderIds?: number[] }): number {
  return tx(() => {
    const folderIds = existingFolders(note.folderIds ?? []);
    const { lastInsertRowid } = udb()
      .prepare(`INSERT INTO items (kind, title, note) VALUES ('note', ?, ?)`)
      .run(note.title.trim() || 'Untitled note', note.note);
    const id = Number(lastInsertRowid);
    linkFolders(id, folderIds);
    linkNoteAssets(id, note.note);
    return id;
  });
}

/** Keeps an imported item's own dates (unix seconds); either may be missing. */
export function setItemDates(id: number, created: number | null, updated: number | null) {
  if (created == null && updated == null) return;
  udb()
    .prepare('UPDATE items SET created_at = coalesce(?, created_at), updated_at = coalesce(?, ?, updated_at) WHERE id = ?')
    .run(created, updated, created, id);
}

export function updateItem(id: number, fields: { title: string; note: string }) {
  const removed = tx(() => {
    udb().prepare(`UPDATE items SET title = ?, note = ?, updated_at = unixepoch() WHERE id = ?`).run(
      fields.title.trim() || 'Untitled',
      fields.note,
      id,
    );
    const row = udb().prepare('SELECT kind FROM items WHERE id = ?').get(id) as { kind: string } | undefined;
    return row?.kind === 'note' ? linkNoteAssets(id, fields.note) : [];
  });
  deleteUnusedAssets(removed);
}

// A note's pictures are its own files, written "asset/<id>" in its markdown (see
// views/markdown.ts). They're linked in item_assets like a clip's files, with "asset/<id>" as the
// url, so the item's file route serves them and deleting the note removes them.
const NOTE_ASSET_REF = /\basset\/([0-9a-f]{64})\b/g;

/** The files a note's markdown names. */
export const noteAssetIds = (note: string) => [...note.matchAll(NOTE_ASSET_REF)].map((m) => m[1]!);

/** Links a file to a note straight away (added while editing), so its page can show it before
 * the note is saved. The next save unlinks it if the note no longer names it. */
export function linkAssetToNote(itemId: number, assetId: string): boolean {
  const row = udb().prepare('SELECT kind FROM items WHERE id = ?').get(itemId) as { kind: string } | undefined;
  if (row?.kind !== 'note') return false;
  udb().prepare('INSERT OR IGNORE INTO item_assets (item_id, asset_id, url) VALUES (?, ?, ?)').run(itemId, assetId, `asset/${assetId}`);
  setNoteText(itemId);
  return true;
}

/** A note's text (for search) is the words of its PDFs. */
function setNoteText(itemId: number) {
  udb()
    .prepare(
      `UPDATE items SET text = coalesce((
         SELECT group_concat(a.text, char(10) || char(10)) FROM item_assets ia JOIN assets a ON a.id = ia.asset_id
         WHERE ia.item_id = items.id AND a.text IS NOT NULL AND a.text != ''), '')
       WHERE id = ? AND kind = 'note'`,
    )
    .run(itemId);
}

/**
 * Links the files a note's markdown refers to (those that exist) and unlinks the ones it no
 * longer does. Notes only: a clip's files come from its page. Returns the unlinked ids, for
 * deleteUnusedAssets once the transaction is done.
 */
function linkNoteAssets(itemId: number, note: string): string[] {
  const wanted = new Set(noteAssetIds(note));
  const linked = (udb().prepare('SELECT asset_id FROM item_assets WHERE item_id = ?').all(itemId) as { asset_id: string }[])
    .map((r) => r.asset_id);
  const exists = udb().prepare('SELECT 1 FROM assets WHERE id = ?');
  const link = udb().prepare('INSERT OR IGNORE INTO item_assets (item_id, asset_id, url) VALUES (?, ?, ?)');
  for (const id of wanted) if (exists.get(id)) link.run(itemId, id, `asset/${id}`);
  const removed = linked.filter((id) => !wanted.has(id));
  const unlink = udb().prepare('DELETE FROM item_assets WHERE item_id = ? AND asset_id = ?');
  for (const id of removed) unlink.run(itemId, id);
  setNoteText(itemId);
  return removed;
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
    `SELECT i.id, i.url, i.created_at, ${FOLDERS_JSON('i.id')} AS folders
     FROM items i
     WHERE i.kind = 'clip' AND i.url >= ? AND i.url < ?`,
  );
  const seen = new Set<number>();
  const matches: { id: number; created_at: number; folders: FolderRef[] }[] = [];
  for (const prefix of urlPrefixes(url)) {
    for (const r of range.all(prefix, `${prefix}\uffff`) as { id: number; url: string; created_at: number; folders: string }[]) {
      if (seen.has(r.id) || urlKey(r.url) !== key) continue;
      seen.add(r.id);
      matches.push({ id: r.id, created_at: r.created_at, folders: parseFolders(r.folders) });
    }
  }
  matches.sort((a, b) => b.created_at - a.created_at || b.id - a.id);
  return { count: matches.length, clips: matches.slice(0, limit) };
}
