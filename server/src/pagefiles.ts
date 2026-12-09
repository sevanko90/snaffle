import fs from 'node:fs';
import path from 'node:path';

// Where a saved page's file lives in a user's folder. Like archived files, pages are spread over
// subfolders by the first characters of their name (pages/ab/cd/<name>), so no folder holds
// thousands of files. The database stores the bare name; this module alone knows the layout.

/** A page file's name, as items.page_file stores it. */
export const PAGE_FILE = /^[0-9a-f-]+\.html\.gz$/;

/** The page's path inside the user's folder (backups use it too). */
export function pageRelPath(file: string): string {
  if (!PAGE_FILE.test(file)) throw new Error('Bad page file name');
  return path.join('pages', file.slice(0, 2), file.slice(2, 4), file);
}

/**
 * Moves pages kept the old way (all in pages/, before Server 0.3.4) into their subfolders. Run
 * when a user's data is opened: after an upgrade, and after restoring an older backup. Returns
 * how many it moved.
 */
export function sortPagesIntoFolders(userDir: string): number {
  const flat = path.join(userDir, 'pages');
  let moved = 0;
  let names: string[];
  try {
    names = fs.readdirSync(flat);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (!PAGE_FILE.test(name)) continue;
    const target = path.join(userDir, pageRelPath(name));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(path.join(flat, name), target);
    moved++;
  }
  return moved;
}
