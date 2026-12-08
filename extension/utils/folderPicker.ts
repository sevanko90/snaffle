import { icon, tile } from './folderSelect';

// "Choose folders" in the popup (the website has the same control on the clip page, in app.js):
// a button whose list opens upwards from its top edge, so it never moves while the chips under it
// wrap. Each row has a tick box (adds or takes off the folder, the list stays open) and the
// folder's name (the same, then the list closes). "New folder…" at the bottom creates one.

export type PickerFolder = { id: string; name: string; color: string; icon: string };

export function folderPicker(
  root: HTMLElement,
  options: {
    /** Creates a folder on the server and returns it. */
    create: (name: string) => Promise<PickerFolder>;
  },
) {
  let folders: PickerFolder[] = [];
  let chosen: string[] = [];
  /** Servers before 0.3 keep one folder per clip: ticking one then unticks the others. */
  let single = false;
  const listeners: (() => void)[] = [];

  const anchor = document.createElement('div');
  anchor.className = 'fp-anchor';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'fp-button';
  button.id = 'choose-folders';
  button.setAttribute('aria-expanded', 'false');
  const label = document.createElement('span');
  label.className = 'fp-label';
  label.textContent = 'Choose folders';
  button.append(icon('folder'), label, icon('chevron-up'));
  const list = document.createElement('div');
  list.className = 'fp-list';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Folders');
  list.hidden = true;
  button.setAttribute('aria-controls', (list.id = 'fp-list'));
  // The folders scroll; "New folder…" stays pinned under them, so it is never scrolled away.
  const rows = document.createElement('div');
  rows.className = 'fp-rows';
  anchor.append(button, list);
  const chips = document.createElement('div');
  chips.className = 'fp-chips';
  chips.id = 'fp-chips';
  root.replaceChildren(anchor, chips);

  function changed() {
    render();
    for (const fn of listeners) fn();
  }

  function toggle(id: string) {
    if (chosen.includes(id)) chosen = chosen.filter((c) => c !== id);
    else chosen = single ? [id] : [...chosen, id];
    changed();
  }

  function row(f: PickerFolder): HTMLElement {
    const on = chosen.includes(f.id);
    const div = document.createElement('div');
    div.className = 'fp-option';
    div.dataset.folder = f.id;
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'fp-tick';
    box.setAttribute('role', 'checkbox');
    box.setAttribute('aria-checked', String(on));
    box.setAttribute('aria-label', `${f.name}, keep the list open`);
    const mark = document.createElement('span');
    mark.className = 'fp-box';
    if (on) mark.append(icon('check', 12));
    box.append(mark);
    box.addEventListener('click', () => {
      toggle(f.id);
      list.querySelector<HTMLElement>(`[data-folder="${CSS.escape(f.id)}"] .fp-tick`)?.focus();
    });
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'fp-name';
    name.setAttribute('aria-pressed', String(on));
    const text = document.createElement('span');
    text.textContent = f.name;
    name.append(tile(f.color, f.icon), text);
    name.addEventListener('click', () => {
      toggle(f.id);
      close(true);
    });
    div.append(box, name);
    return div;
  }

  function newFolderRow(): HTMLElement {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'fp-new';
    const text = document.createElement('span');
    text.textContent = 'New folder…';
    add.append(icon('plus'), text);
    add.addEventListener('click', () => {
      const input = document.createElement('input');
      input.className = 'fp-new-input';
      input.placeholder = 'Folder name, then Enter';
      input.setAttribute('aria-label', 'New folder name');
      add.replaceWith(input);
      input.focus();
      input.addEventListener('keydown', async (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          input.replaceWith(newFolderRow());
        } else if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          const name = input.value.trim();
          if (!name) return;
          input.disabled = true;
          try {
            const f = await options.create(name);
            if (!folders.some((x) => x.id === f.id)) folders = [...folders, f].sort((a, b) => a.name.localeCompare(b.name));
            if (!chosen.includes(f.id)) chosen = single ? [f.id] : [...chosen, f.id];
            changed();
            close(true);
          } catch (err) {
            input.disabled = false;
            input.setCustomValidity((err as Error).message);
            input.reportValidity();
          }
        }
      });
    });
    return add;
  }

  function render() {
    const scroll = rows.scrollTop;
    rows.replaceChildren(...folders.map(row));
    const sep = document.createElement('div');
    sep.className = 'fp-sep';
    list.replaceChildren(rows, sep, newFolderRow());
    rows.scrollTop = scroll;
    const picked = folders.filter((f) => chosen.includes(f.id));
    if (!picked.length) {
      const none = document.createElement('span');
      none.className = 'fp-none';
      none.textContent = 'No folder';
      chips.replaceChildren(none);
      return;
    }
    chips.replaceChildren(
      ...picked.map((f) => {
        const chip = document.createElement('span');
        chip.className = 'folder-chip picked';
        chip.dataset.folder = f.id;
        const name = document.createElement('span');
        name.textContent = f.name;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'chip-x';
        x.title = 'Take out of this folder';
        x.setAttribute('aria-label', `Take out of ${f.name}`);
        x.append(icon('x', 12));
        x.addEventListener('click', () => toggle(f.id));
        chip.append(tile(f.color, f.icon), name, x);
        return chip;
      }),
    );
  }

  // The list opens upwards, and a popup never grows above its top edge: a page that has not been
  // clipped before makes a short popup, so fit the list into the room above the button.
  function fit() {
    const room = button.getBoundingClientRect().top - 8;
    list.style.maxHeight = `${Math.max(120, Math.min(300, room))}px`;
  }

  function open() {
    fit();
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    list.querySelector<HTMLElement>('.fp-tick')?.focus();
  }
  function close(focus = false) {
    if (list.hidden) return;
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  }

  button.addEventListener('click', () => (list.hidden ? open() : close()));
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation(); // don't close the popup
      close(true);
    }
  });
  document.addEventListener('click', (event) => {
    // composedPath: the row clicked may have been redrawn (and so detached) by now.
    if (!event.composedPath().includes(anchor)) close();
  });
  render();

  return {
    setFolders(list: PickerFolder[]) {
      folders = list;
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
      label.textContent = single ? 'Choose folder' : 'Choose folders';
      render();
    },
    chosen: () => [...chosen],
    onChange(fn: () => void) {
      listeners.push(fn);
    },
  };
}
