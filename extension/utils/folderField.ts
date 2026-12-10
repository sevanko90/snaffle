import { icon, tile } from './folderSelect';

// The popup's folder field: the chosen folders sit in it as chips, and typing finds a folder or
// names a new one. Its list opens upwards over the note (a popup can't grow above its top), only
// as tall as the room there. Under the field, "Suggested": folders used for this site before,
// then the latest used, one click each.
//
// Keys in the field: ↑/↓ move through the list, Enter adds the highlighted folder (or makes the
// new one when nothing matches), Backspace on an empty field takes off the last chip, Escape
// closes the list. ⌘/Ctrl + Enter is left to the form (clip).

export type PickerFolder = {
  id: string;
  name: string;
  color: string;
  icon: string;
  /** Items in it (from server 0.5.0). */
  count?: number;
  /** When something last went into it, unix seconds (from server 0.5.0). */
  lastUsed?: number | null;
  /** How many of this site's clips are in it (from server 0.5.0). */
  siteClips?: number;
};

const SUGGESTIONS = 4;

export function folderField(
  root: HTMLElement,
  options: {
    /** Creates a folder on the server and returns it. */
    create: (name: string) => Promise<PickerFolder>;
  },
) {
  let folders: PickerFolder[] = [];
  let chosen: string[] = [];
  /** Servers before 0.3 keep one folder per clip: choosing one replaces the other. */
  let single = false;
  /** The highlighted row (an index into the rows shown), for ↑/↓ and Enter. */
  let active = 0;
  /** "New folder…" was clicked with nothing typed: the field asks for the name. */
  let naming = false;
  let error = '';
  const listeners: (() => void)[] = [];

  const anchor = el('div', 'ff-anchor');
  const list = el('div', 'ff-list');
  list.hidden = true;
  // The folders scroll; the "New folder" row is pinned under them, so it's always in view.
  const box = el('div', 'ff-box');
  box.id = 'ff-box';
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', 'Folders');
  const rows = el('div', 'ff-rows');
  const pinned = el('div', 'ff-pinned');
  box.append(rows, pinned);
  const footer = el('p', 'ff-footer');
  list.append(box, footer);

  const field = el('div', 'ff-field');
  field.id = 'ff-field';
  const input = document.createElement('input');
  input.className = 'ff-input';
  input.id = 'ff-input';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-label', 'Folders');
  input.setAttribute('aria-controls', box.id);
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list');
  const toggleButton = document.createElement('button');
  toggleButton.type = 'button';
  toggleButton.className = 'ff-toggle';
  toggleButton.setAttribute('aria-label', 'Show folders');
  toggleButton.tabIndex = -1;
  toggleButton.append(icon('chevron-up', 14));
  anchor.append(list, field);

  const suggested = el('div', 'ff-suggested');
  suggested.id = 'ff-suggested';
  root.replaceChildren(anchor, suggested);

  const query = () => input.value.trim();
  const isChosen = (id: string) => chosen.includes(id);

  function changed() {
    render();
    for (const fn of listeners) fn();
  }

  function toggle(id: string) {
    if (isChosen(id)) chosen = chosen.filter((c) => c !== id);
    else chosen = single ? [id] : [...chosen, id];
    input.value = '';
    naming = false;
    active = 0;
    changed();
  }

  /** Latest used first (when the server says), then by name. */
  function byUse(a: PickerFolder, b: PickerFolder) {
    return (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || a.name.localeCompare(b.name);
  }

  /** The folders matching what's typed: names starting with it first. */
  function matches(): PickerFolder[] {
    const q = query().toLowerCase();
    if (!q) return [...folders].sort(byUse);
    const at = (f: PickerFolder) => f.name.toLowerCase().indexOf(q);
    return folders.filter((f) => at(f) >= 0).sort((a, b) => Number(at(a) > 0) - Number(at(b) > 0) || a.name.localeCompare(b.name));
  }

  /** What's typed, if it would be a new folder (no folder has that name). */
  function newName(): string | null {
    const q = query();
    return q && !folders.some((f) => f.name.toLowerCase() === q.toLowerCase()) ? q : null;
  }

  type Row = { kind: 'folder'; folder: PickerFolder } | { kind: 'new'; name: string | null };
  /** The rows shown: the folders, then "New folder…"; a new name with no match leads instead. */
  function currentRows(): Row[] {
    const found = matches().map((folder): Row => ({ kind: 'folder', folder }));
    const name = newName();
    if (name && !found.length) return [{ kind: 'new', name }];
    if (query() && !name) return found; // an existing folder's exact name: nothing to make
    return [...found, { kind: 'new', name }];
  }

  async function create(name: string) {
    error = '';
    input.disabled = true;
    try {
      const f = await options.create(name);
      if (!folders.some((x) => x.id === f.id)) folders = [...folders, f];
      if (!isChosen(f.id)) chosen = single ? [f.id] : [...chosen, f.id];
      input.value = '';
      naming = false;
      active = 0;
      changed();
    } catch (err) {
      error = (err as Error).message;
      render();
    } finally {
      input.disabled = false;
      input.focus();
    }
  }

  function choose(row: Row) {
    if (row.kind === 'folder') toggle(row.folder.id);
    else if (row.name) void create(row.name);
    else {
      naming = true;
      render();
    }
    input.focus();
  }

  function rowElement(row: Row, index: number): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.tabIndex = -1; // the field keeps the focus; ↑/↓ move through the rows
    b.id = `ff-row-${index}`;
    b.setAttribute('role', 'option');
    b.classList.toggle('active', index === active);
    if (row.kind === 'folder') {
      const f = row.folder;
      b.className += ' ff-option';
      b.dataset.folder = f.id;
      b.setAttribute('aria-selected', String(isChosen(f.id)));
      const name = el('span', 'ff-name');
      name.textContent = f.name;
      b.append(tile(f.color, f.icon), name);
      if (f.count != null) {
        const count = el('span', 'ff-count');
        count.textContent = String(f.count);
        b.append(count);
      }
      const mark = el('span', 'ff-mark');
      if (isChosen(f.id)) mark.append(icon('check', 14));
      b.append(mark);
    } else {
      b.className += ' ff-new';
      b.classList.toggle('lead', index === 0 && !!row.name);
      const name = el('span', 'ff-name');
      name.textContent = row.name ? `New folder: ${row.name}` : 'New folder…';
      b.append(icon('plus', 14), name);
      if (row.name && index === active) {
        const key = el('span', 'ff-key');
        key.textContent = 'Enter';
        b.append(key);
      }
    }
    // mousedown, not click: the field mustn't lose focus (which would close the list).
    b.addEventListener('mousedown', (event) => {
      event.preventDefault();
      choose(row);
    });
    return b;
  }

  function renderList() {
    if (list.hidden) return;
    const shown = currentRows();
    active = Math.min(active, shown.length - 1);
    const scroll = rows.scrollTop;
    const elements = shown.map(rowElement);
    rows.replaceChildren(...elements.filter((_, i) => shown[i]!.kind === 'folder'));
    pinned.replaceChildren(...elements.filter((_, i) => shown[i]!.kind === 'new'));
    rows.hidden = !rows.childElementCount;
    rows.scrollTop = scroll;
    rows.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', `ff-row-${active}`);
    footer.classList.toggle('error', !!error);
    const leadsNew = shown[0]?.kind === 'new' && !!(shown[0] as { name: string | null }).name;
    footer.textContent = error || (leadsNew ? 'Enter makes it' : 'Enter adds · a new name makes a folder');
  }

  function render() {
    const picked = chosen.map((id) => folders.find((f) => f.id === id)).filter((f): f is PickerFolder => !!f);
    field.replaceChildren(
      ...picked.map((f) => {
        const chip = el('span', 'ff-chip');
        chip.dataset.folder = f.id;
        const name = el('span', 'ff-chip-name');
        name.textContent = f.name;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'ff-chip-x';
        x.title = 'Take out of this folder';
        x.setAttribute('aria-label', `Take out of ${f.name}`);
        x.append(icon('x', 12));
        x.addEventListener('click', () => {
          toggle(f.id);
          input.focus();
        });
        chip.append(tile(f.color, f.icon), name, x);
        return chip;
      }),
      input,
      toggleButton,
    );
    input.placeholder = naming
      ? 'Name the new folder…'
      : single
        ? picked.length ? 'Find or make another (replaces it)…' : 'Find or make a folder…'
        : picked.length ? 'Find or make another…' : 'Find or make a folder…';

    // Suggestions: folders with this site's clips (most first), then the latest used. Only from
    // servers that say how folders are used (0.5.0); none for older ones.
    const usable = folders.some((f) => f.lastUsed != null || (f.siteClips ?? 0) > 0);
    const picks = usable
      ? folders
          .filter((f) => !isChosen(f.id) && ((f.siteClips ?? 0) > 0 || f.lastUsed != null))
          .sort((a, b) => (b.siteClips ?? 0) - (a.siteClips ?? 0) || byUse(a, b))
          .slice(0, SUGGESTIONS)
      : [];
    suggested.hidden = !picks.length;
    const label = el('span', 'ff-suggested-label');
    label.textContent = 'Suggested';
    suggested.replaceChildren(
      label,
      ...picks.map((f) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ff-suggestion';
        b.dataset.folder = f.id;
        b.title = (f.siteClips ?? 0) > 0 ? `${f.siteClips} clip${f.siteClips === 1 ? '' : 's'} from this site` : 'Used lately';
        const dot = el('span', 'ff-dot');
        dot.dataset.color = f.color;
        const name = el('span');
        name.textContent = f.name;
        b.append(dot, name);
        b.addEventListener('click', () => toggle(f.id));
        return b;
      }),
    );
    renderList();
  }

  // The list opens upwards, and a popup never grows above its top edge: fit the list into the
  // room above the field.
  function open() {
    if (!list.hidden) return;
    list.hidden = false;
    field.classList.add('open');
    input.setAttribute('aria-expanded', 'true');
    toggleButton.setAttribute('aria-label', 'Hide folders');
    renderList();
    // Room above the field, less the list's own padding, border, footer and the gap under it.
    const overhead = list.getBoundingClientRect().height - rows.getBoundingClientRect().height;
    const room = field.getBoundingClientRect().top - 4 - overhead - 4;
    rows.style.maxHeight = `${Math.max(56, Math.min(196, room))}px`;
  }
  function close() {
    if (list.hidden) return;
    list.hidden = true;
    field.classList.remove('open');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    toggleButton.setAttribute('aria-label', 'Show folders');
    naming = false;
    error = '';
    render();
  }

  input.addEventListener('focus', open);
  input.addEventListener('blur', () => {
    input.value = '';
    close();
  });
  input.addEventListener('input', () => {
    naming = false;
    error = '';
    active = 0;
    open();
    renderList();
  });
  input.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey) return; // ⌘/Ctrl + Enter clips
    const shown = currentRows();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      active = (active + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      renderList();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (list.hidden) return open();
      const row = shown[active];
      if (row) choose(row);
    } else if (event.key === 'Backspace' && !input.value && chosen.length) {
      event.preventDefault();
      toggle(chosen[chosen.length - 1]!);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation(); // don't close the popup
      input.value = '';
      close();
    }
  });
  // Buttons here (×, suggestions, the arrow) leave the focus where it is: a blur redraws the
  // field, which would swap the button out from under the click.
  root.addEventListener('mousedown', (event) => {
    if ((event.target as HTMLElement).closest('button')) event.preventDefault();
  });
  // A click anywhere in the field (between chips) goes to the text box.
  field.addEventListener('mousedown', (event) => {
    if (event.target === input || (event.target as HTMLElement).closest('.ff-chip-x')) return;
    event.preventDefault();
    if (document.activeElement === input && !list.hidden) close();
    else input.focus();
    if (list.hidden) open();
  });
  render();

  return {
    setFolders(next: PickerFolder[]) {
      folders = next;
      chosen = chosen.filter((id) => folders.some((f) => f.id === id));
      render();
    },
    /** Chooses these folders (those that exist), without counting as the user's choice. */
    setChosen(ids: string[]) {
      chosen = ids.filter((id) => folders.some((f) => f.id === id));
      if (single) chosen = chosen.slice(0, 1);
      render();
    },
    setSingle(value: boolean) {
      single = value;
      if (single) chosen = chosen.slice(0, 1);
      render();
    },
    chosen: () => [...chosen],
    onChange(fn: () => void) {
      listeners.push(fn);
    },
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}
