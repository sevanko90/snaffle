import { udb } from '../userdata.ts';

export type Theme = { id: number; name: string; description: string; created_at: number };
export type ThemeWithCount = Theme & { item_count: number };

export function listThemes(): ThemeWithCount[] {
  return udb()
    .prepare(
      `SELECT t.*, count(i.id) AS item_count
       FROM themes t LEFT JOIN items i ON i.theme_id = t.id
       GROUP BY t.id ORDER BY t.name COLLATE NOCASE`,
    )
    .all() as ThemeWithCount[];
}

export function getTheme(id: number): Theme | undefined {
  return udb().prepare('SELECT * FROM themes WHERE id = ?').get(id) as Theme | undefined;
}

export function findThemeByName(name: string): Theme | undefined {
  return udb().prepare('SELECT * FROM themes WHERE name = ?').get(name.trim()) as Theme | undefined;
}

/** Creates a theme, or returns the existing one with the same name (case-insensitive). */
export function createTheme(name: string, description = ''): Theme {
  const clean = name.trim();
  if (!clean) throw new Error('Theme name is required');
  const existing = findThemeByName(clean);
  if (existing) return existing;
  const { lastInsertRowid } = udb()
    .prepare('INSERT INTO themes (name, description) VALUES (?, ?)')
    .run(clean, description.trim());
  return getTheme(Number(lastInsertRowid))!;
}

export function updateTheme(id: number, name: string, description: string) {
  const clean = name.trim();
  if (!clean) throw new Error('Theme name is required');
  const clash = findThemeByName(clean);
  if (clash && clash.id !== id) throw new Error(`A theme called "${clean}" already exists`);
  udb().prepare('UPDATE themes SET name = ?, description = ? WHERE id = ?').run(clean, description.trim(), id);
}

/** Deletes a theme. Its items are kept and become unthemed (ON DELETE SET NULL). */
export function deleteTheme(id: number) {
  udb().prepare('DELETE FROM themes WHERE id = ?').run(id);
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Themes whose name or description matches a search: every search word must start a word in
 * the theme (so "kit rem" finds "Kitchen remodel"). Exclusions ("-word") and quotes are
 * ignored. Themes are few (tens), so this runs in memory.
 */
export function matchThemes(query: string, themes: ThemeWithCount[]): ThemeWithCount[] {
  const terms = fold(query)
    .split(/\s+/)
    .filter((t) => t && !t.startsWith('-'))
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (!terms.length) return [];
  return themes.filter((t) => {
    const words = fold(`${t.name} ${t.description}`).split(/[^\p{L}\p{N}]+/u);
    return terms.every((term) => words.some((w) => w.startsWith(term)));
  });
}
