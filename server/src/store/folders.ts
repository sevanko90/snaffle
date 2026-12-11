import { tx, udb } from '../userdata.ts';
import { DEFAULT_ICON, isFolderColor, isFolderIcon, FOLDER_COLORS, type FolderColor, type FolderIcon } from '../shared/icons.ts';

export type Folder = { id: number; name: string; description: string; color: FolderColor; icon: FolderIcon; created_at: number };
export type FolderLook = { color?: unknown; icon?: unknown };

/** The colour a new folder gets when none is chosen: the least used, so folders look distinct. */
function nextColor(): FolderColor {
  const used = new Map<string, number>();
  for (const r of udb().prepare('SELECT color, count(*) AS n FROM folders GROUP BY color').all() as { color: string; n: number }[]) {
    used.set(r.color, r.n);
  }
  const colors = Object.keys(FOLDER_COLORS) as FolderColor[];
  return colors.reduce((best, c) => ((used.get(c) ?? 0) < (used.get(best) ?? 0) ? c : best), colors[0]!);
}
/** `shared`: the folder has a live share (adding to it publishes), 1 or 0. */
export type FolderWithCount = Folder & { item_count: number; shared: number };

export function listFolders(): FolderWithCount[] {
  return udb()
    .prepare(
      `SELECT t.*, count(x.item_id) AS item_count,
              EXISTS (SELECT 1 FROM shares s WHERE s.folder_id = t.id AND s.revoked_at IS NULL
                      AND (s.expires_at IS NULL OR s.expires_at > unixepoch())) AS shared
       FROM folders t LEFT JOIN item_folders x ON x.folder_id = t.id
       GROUP BY t.id ORDER BY t.name COLLATE NOCASE`,
    )
    .all() as FolderWithCount[];
}

/**
 * How each folder is used, for the popup's suggestions: when something last went into it, and
 * (given a site's host, without www.) how many of that site's items are in it.
 */
export function folderUsage(host?: string): Map<number, { lastUsed: number | null; siteClips: number }> {
  const rows = udb()
    .prepare(
      `SELECT f.id, max(x.added_at) AS last_used, coalesce(sum(i.host = ?), 0) AS site_clips
       FROM folders f LEFT JOIN item_folders x ON x.folder_id = f.id LEFT JOIN items i ON i.id = x.item_id
       GROUP BY f.id`,
    )
    .all(host ?? null) as { id: number; last_used: number | null; site_clips: number }[];
  return new Map(rows.map((r) => [r.id, { lastUsed: r.last_used, siteClips: r.site_clips }]));
}

export function getFolder(id: number): Folder | undefined {
  return udb().prepare('SELECT * FROM folders WHERE id = ?').get(id) as Folder | undefined;
}

export function findFolderByName(name: string): Folder | undefined {
  return udb().prepare('SELECT * FROM folders WHERE name = ?').get(name.trim()) as Folder | undefined;
}

/** Creates a folder, or returns the existing one with the same name (case-insensitive). */
export function createFolder(name: string, description = '', look: FolderLook = {}): Folder {
  const clean = name.trim();
  if (!clean) throw new Error('Folder name is required');
  const existing = findFolderByName(clean);
  if (existing) return existing;
  const color = isFolderColor(look.color) ? look.color : nextColor();
  const icon = isFolderIcon(look.icon) ? look.icon : DEFAULT_ICON;
  const { lastInsertRowid } = udb()
    .prepare('INSERT INTO folders (name, description, color, icon) VALUES (?, ?, ?, ?)')
    .run(clean, description.trim(), color, icon);
  return getFolder(Number(lastInsertRowid))!;
}

export function updateFolder(id: number, name: string, description: string, look: FolderLook = {}) {
  const clean = name.trim();
  if (!clean) throw new Error('Folder name is required');
  const clash = findFolderByName(clean);
  if (clash && clash.id !== id) throw new Error(`A folder called "${clean}" already exists`);
  const current = getFolder(id);
  const color = isFolderColor(look.color) ? look.color : (current?.color ?? 'grey');
  const icon = isFolderIcon(look.icon) ? look.icon : (current?.icon ?? DEFAULT_ICON);
  udb()
    .prepare('UPDATE folders SET name = ?, description = ?, color = ?, icon = ? WHERE id = ?')
    .run(clean, description.trim(), color, icon, id);
}

/** For the delete confirmation: how many items the folder holds, and how many are in other folders too. */
export function folderDeleteStats(id: number): { items: number; elsewhere: number } {
  return udb()
    .prepare(
      `SELECT count(*) AS items,
              coalesce(sum(EXISTS (SELECT 1 FROM item_folders o WHERE o.item_id = x.item_id AND o.folder_id <> x.folder_id)), 0) AS elsewhere
       FROM item_folders x WHERE x.folder_id = ?`,
    )
    .get(id) as { items: number; elsewhere: number };
}

/** Deletes a folder. Its items are kept: they stay in their other folders, or go to "No folder". */
export function deleteFolder(id: number) {
  tx(() => {
    udb().prepare('DELETE FROM folders WHERE id = ?').run(id); // its item_folders rows go with it
  });
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Folders whose name or description matches a search: every search word must start a word in
 * the folder (so "kit rem" finds "Kitchen remodel"). Exclusions ("-word") and quotes are
 * ignored. Folders are few (tens), so this runs in memory.
 */
export function matchFolders(query: string, folders: FolderWithCount[]): FolderWithCount[] {
  const terms = fold(query)
    .split(/\s+/)
    .filter((t) => t && !t.startsWith('-'))
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (!terms.length) return [];
  return folders.filter((t) => {
    const words = fold(`${t.name} ${t.description}`).split(/[^\p{L}\p{N}]+/u);
    return terms.every((term) => words.some((w) => w.startsWith(term)));
  });
}
