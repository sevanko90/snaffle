import { db, tx } from '../db.ts';
import { deletePage, savePage } from './pages.ts';

export type ItemKind = 'clip' | 'note';

export type Item = {
  id: number;
  kind: ItemKind;
  theme_id: number | null;
  title: string;
  note: string;
  url: string | null;
  site_name: string | null;
  byline: string | null;
  excerpt: string | null;
  text: string;
  page_file: string | null;
  page_bytes: number | null;
  created_at: number;
  updated_at: number;
};

export type ItemSummary = Pick<
  Item,
  'id' | 'kind' | 'theme_id' | 'title' | 'url' | 'site_name' | 'excerpt' | 'note' | 'created_at'
> & {
  theme_name: string | null;
  /** Search snippet with matches wrapped in \u0001 ... \u0002 (escape, then highlight). */
  snippet: string | null;
};

/** `undefined` = all items, `null` = unthemed only, number = one theme. */
export type ThemeFilter = number | null | undefined;

export type SearchOptions = {
  query?: string;
  theme?: ThemeFilter;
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

function themeClause(theme: ThemeFilter, params: (string | number)[]) {
  if (theme === undefined) return '';
  if (theme === null) return ' AND i.theme_id IS NULL';
  params.push(theme);
  return ' AND i.theme_id = ?';
}

function kindClause(kind: ItemKind | undefined, params: (string | number)[]) {
  if (!kind) return '';
  params.push(kind);
  return ' AND i.kind = ?';
}

const SUMMARY_COLUMNS = `i.id, i.kind, i.theme_id, t.name AS theme_name, i.title, i.url, i.site_name,
  i.excerpt, substr(i.note, 1, 400) AS note, i.created_at`;

export function searchItems(opts: SearchOptions): { items: ItemSummary[]; hasMore: boolean } {
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = opts.offset ?? 0;
  const params: (string | number)[] = [];
  const fts = opts.query ? toFtsQuery(opts.query) : null;

  let sql: string;
  if (fts) {
    params.push(fts);
    sql = `SELECT ${SUMMARY_COLUMNS},
             snippet(items_fts, -1, char(1), char(2), '…', 24) AS snippet
           FROM items_fts f
           JOIN items i ON i.id = f.rowid
           LEFT JOIN themes t ON t.id = i.theme_id
           WHERE items_fts MATCH ?`;
    sql += themeClause(opts.theme, params) + kindClause(opts.kind, params);
    sql += ' ORDER BY bm25(items_fts, 10.0, 5.0, 2.0, 1.0)';
  } else {
    sql = `SELECT ${SUMMARY_COLUMNS}, NULL AS snippet
           FROM items i LEFT JOIN themes t ON t.id = i.theme_id
           WHERE 1 = 1`;
    sql += themeClause(opts.theme, params) + kindClause(opts.kind, params);
    sql += ' ORDER BY i.created_at DESC, i.id DESC';
  }
  sql += ' LIMIT ? OFFSET ?';
  params.push(limit + 1, offset);

  const rows = db.prepare(sql).all(...params) as ItemSummary[];
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

export function countUnthemed(): number {
  return (db.prepare('SELECT count(*) AS n FROM items WHERE theme_id IS NULL').get() as { n: number }).n;
}

export function countAll(): number {
  return (db.prepare('SELECT count(*) AS n FROM items').get() as { n: number }).n;
}

export function getItem(id: number): Item | undefined {
  return db.prepare('SELECT * FROM items WHERE id = ?').get(id) as Item | undefined;
}

export type NewClip = {
  url: string;
  title: string;
  note?: string;
  themeId?: number | null;
  siteName?: string | null;
  byline?: string | null;
  excerpt?: string | null;
  text?: string;
  html?: string | null;
};

export function createClip(clip: NewClip): number {
  const page = clip.html ? savePage(clip.html) : null;
  try {
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO items (kind, theme_id, title, note, url, site_name, byline, excerpt, text, page_file, page_bytes)
         VALUES ('clip', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        clip.themeId ?? null,
        clip.title.trim() || clip.url,
        clip.note?.trim() ?? '',
        clip.url,
        clip.siteName ?? null,
        clip.byline ?? null,
        clip.excerpt ?? null,
        clip.text ?? '',
        page?.file ?? null,
        page?.bytes ?? null,
      );
    return Number(lastInsertRowid);
  } catch (err) {
    deletePage(page?.file);
    throw err;
  }
}

export function createNote(note: { title: string; note: string; themeId?: number | null }): number {
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO items (kind, theme_id, title, note) VALUES ('note', ?, ?, ?)`)
    .run(note.themeId ?? null, note.title.trim() || 'Untitled note', note.note);
  return Number(lastInsertRowid);
}

export function updateItem(id: number, fields: { title: string; note: string }) {
  db.prepare(`UPDATE items SET title = ?, note = ?, updated_at = unixepoch() WHERE id = ?`).run(
    fields.title.trim() || 'Untitled',
    fields.note,
    id,
  );
}

export function moveItems(ids: number[], themeId: number | null) {
  tx(() => {
    const stmt = db.prepare('UPDATE items SET theme_id = ?, updated_at = unixepoch() WHERE id = ?');
    for (const id of ids) stmt.run(themeId, id);
  });
}

export function deleteItems(ids: number[]) {
  const files: (string | null)[] = [];
  tx(() => {
    const get = db.prepare('SELECT page_file FROM items WHERE id = ?');
    const del = db.prepare('DELETE FROM items WHERE id = ?');
    for (const id of ids) {
      const row = get.get(id) as { page_file: string | null } | undefined;
      if (!row) continue;
      files.push(row.page_file);
      del.run(id);
    }
  });
  // Remove files only after the rows are gone, so a failed transaction never orphans a row.
  for (const f of files) deletePage(f);
}
