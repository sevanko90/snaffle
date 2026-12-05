import { svg } from '../../server/src/shared/icons';

// The folder dropdown from the design system (the website has the same one, in app.js): a button
// that opens a list showing each folder's coloured tile. The <select> stays, hidden, and keeps the
// value, so the rest of the popup reads and listens to it as before. Options carry their look in
// data-color and data-icon.

function icon(name: string, size = 16): HTMLElement {
  const holder = document.createElement('span');
  holder.innerHTML = svg(name, size); // static markup from the icon list, never page or server text
  return holder.firstElementChild as HTMLElement;
}

function tile(color: string | undefined, iconName: string | undefined): HTMLElement {
  const el = document.createElement('span');
  el.className = 'tile md';
  el.setAttribute('aria-hidden', 'true');
  if (color) el.dataset.color = color;
  el.append(icon(iconName || 'folder'));
  return el;
}

/** Turns a select (inside a .folder-select wrapper) into the folder dropdown. Call refresh() after changing its options. */
export function folderDropdown(select: HTMLSelectElement) {
  const wrapper = select.parentElement!;
  wrapper.classList.add('enhanced');
  const label = select.getAttribute('aria-label') || 'Folder';
  const listId = `ts-${Math.random().toString(36).slice(2, 9)}`;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ts-button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', listId);
  button.setAttribute('aria-label', label);

  const list = document.createElement('ul');
  list.className = 'ts-list';
  list.id = listId;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  list.hidden = true;
  wrapper.append(button, list);

  let options: HTMLLIElement[] = [];
  let active = -1;

  function build() {
    options = [...select.options].map((option, i) => {
      const li = document.createElement('li');
      li.className = option.dataset.new ? 'ts-option new' : 'ts-option';
      li.id = `${listId}-${i}`;
      li.setAttribute('role', 'option');
      const name = document.createElement('span');
      name.className = 'ts-label';
      name.textContent = option.textContent?.trim() ?? '';
      const check = icon('check');
      check.classList.add('ts-check');
      li.append(tile(option.dataset.color, option.dataset.icon), name, check);
      li.addEventListener('click', () => choose(i));
      return li;
    });
    list.replaceChildren(...options);
    render();
  }

  function render() {
    const option = select.options[select.selectedIndex] ?? select.options[0];
    if (!option) return;
    const current = document.createElement('span');
    current.className = 'ts-label';
    current.textContent = option.textContent?.trim() ?? '';
    button.replaceChildren(tile(option.dataset.color, option.dataset.icon), current, icon('chevron-down'));
    options.forEach((li, i) => li.setAttribute('aria-selected', String(i === select.selectedIndex)));
  }

  function setActive(i: number) {
    active = Math.max(0, Math.min(options.length - 1, i));
    options.forEach((li, j) => li.classList.toggle('active', j === active));
    button.setAttribute('aria-activedescendant', options[active]!.id);
    options[active]!.scrollIntoView({ block: 'nearest' });
  }

  function open() {
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    setActive(select.selectedIndex);
  }

  function close() {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-activedescendant');
  }

  function choose(i: number) {
    close();
    button.focus();
    if (select.selectedIndex === i) return;
    select.selectedIndex = i;
    render();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  button.addEventListener('click', () => (list.hidden ? open() : close()));
  button.addEventListener('keydown', (event) => {
    const isOpen = !list.hidden;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) return open();
      setActive(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if ((event.key === 'Enter' || event.key === ' ') && isOpen) {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation(); // don't close the popup
      close();
    } else if (event.key === 'Tab') {
      close();
    }
  });
  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target as Node)) close();
  });
  select.addEventListener('change', render);
  build();
  return { refresh: build, focus: () => button.focus() };
}

export { icon, tile };
