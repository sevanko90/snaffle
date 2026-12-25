// Small progressive enhancements for the server-rendered pages.
document.documentElement.classList.add('js');

// Confirm before submitting destructive forms: <form data-confirm="..."> or a submit button
// with data-confirm.
// (Capture phase: before htmx's own submit handling in the reading pane.)
document.addEventListener('submit', (event) => {
  const message = event.submitter?.dataset.confirm || event.target.dataset?.confirm;
  if (message && !confirm(message)) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);

// Clip and note pages: Edit swaps the note's reading view (with links) for the textarea.
document.addEventListener('click', (event) => {
  const button = event.target.closest?.('.note-edit');
  if (!button) return;
  const field = button.closest('.note-field');
  field.setAttribute('data-editing', '');
  field.closest('form')?.classList.add('dirty');
  const textarea = field.querySelector('textarea');
  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
});

// Clip and note pages: Save and Cancel show once something is changed.
document.addEventListener('input', (event) => {
  // (Folders save themselves when their list closes.)
  if (event.target.closest?.('.folder-picker')) return;
  event.target.closest?.('.clip-head-form')?.classList.add('dirty');
});
document.addEventListener('change', (event) => {
  if (event.target.closest?.('[data-autosubmit]')) event.target.form?.requestSubmit();
});
// A title that wraps like a heading: Enter saves rather than starting a new line.
// Note and clip pages, new note: Cmd or Ctrl + Enter saves from any field, as in the extension.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
  const form = event.target.closest?.('form[data-save-shortcut]');
  if (!form) return;
  event.preventDefault();
  form.requestSubmit();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || !event.target.matches?.('textarea[data-enter-submits]')) return;
  event.preventDefault();
  event.target.form?.requestSubmit();
});
// Browsers without field-sizing: grow the title to fit.
for (const el of document.querySelectorAll('textarea[data-enter-submits]')) {
  if (CSS.supports('field-sizing', 'content')) break;
  const fit = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; };
  el.addEventListener('input', fit);
  fit();
}

// --- passkeys (WebAuthn, using the browser's built-in JSON helpers) -------------------------

const passkeySupported =
  typeof PublicKeyCredential !== 'undefined' &&
  typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
  typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function';

function showPasskeyError(message) {
  const el = document.querySelector('.passkey-error');
  if (!el) return alert(message);
  el.textContent = message;
  el.hidden = false;
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function friendly(err) {
  if (err?.name === 'NotAllowedError') return 'Passkey request was cancelled or timed out.';
  if (err?.name === 'InvalidStateError') return 'This device already has a passkey for this site.';
  return err?.message || String(err);
}

document.getElementById('passkey-login')?.addEventListener('click', async (event) => {
  if (!passkeySupported) return showPasskeyError('This browser does not support passkeys here. Use your password.');
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { key, options } = await postJson('/auth/passkey/options');
    const credential = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    });
    const result = await postJson('/auth/passkey/verify', {
      key,
      response: credential.toJSON(),
      next: button.dataset.next,
    });
    location.href = result.next || '/';
  } catch (err) {
    showPasskeyError(friendly(err));
  } finally {
    button.disabled = false;
  }
});

document.getElementById('passkey-register')?.addEventListener('click', async (event) => {
  if (!passkeySupported) return showPasskeyError('This browser does not support passkeys.');
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { key, options } = await postJson('/settings/passkeys/options');
    const credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    });
    const name = document.getElementById('passkey-name')?.value || guessDeviceName();
    await postJson('/settings/passkeys/verify', { key, response: credential.toJSON(), name });
    location.href = '/settings?done=1';
  } catch (err) {
    showPasskeyError(friendly(err));
  } finally {
    button.disabled = false;
  }
});

function guessDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Passkey';
}

// Pressing "/" focuses search, like many sites.
document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.target.closest('input, textarea, select') || event.target.isContentEditable) return;
  const search = document.querySelector('.search input[type=search]');
  if (search) {
    event.preventDefault();
    search.focus();
  }
});

// --- restore a backup on the setup page -----------------------------------------------------

document.getElementById('restore-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = document.querySelector('.restore-status');
  const show = (text, ok) => {
    status.textContent = text;
    status.className = `restore-status flash ${ok ? 'ok' : 'error'}`;
    status.hidden = false;
  };
  const code = document.getElementById('setup-code');
  if (!code.value.trim()) {
    code.focus();
    return show('Enter the setup code above first.', false);
  }
  const file = document.getElementById('restore-file').files[0];
  if (!file) return show('Choose a backup file.', false);
  const button = event.target.querySelector('button');
  button.disabled = true;
  show(`Uploading and restoring ${(file.size / 1024 / 1024).toFixed(1)} MB…`, true);
  try {
    const res = await fetch('/setup/restore', {
      method: 'PUT',
      headers: { 'X-Setup-Code': code.value.replace(/\D/g, ''), 'Content-Type': 'application/gzip' },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Restore failed (${res.status})`);
    location.href = '/login?restored=1';
  } catch (err) {
    show(err.message, false);
    button.disabled = false;
  }
});

// Copy buttons: <button data-copy="#element-id">
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  const text = document.querySelector(button.dataset.copy)?.textContent ?? '';
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    // Clipboard needs HTTPS or localhost; fall back to selecting the text.
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(button.dataset.copy));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    button.textContent = 'Selected: press Ctrl/⌘+C';
  }
  setTimeout(() => (button.textContent = 'Copy'), 2500);
});

// Settings → Email in: Test connection runs in the background, so the page (and the password
// typed in it) stays put. While it runs, the button shows a spinner and cancels it.
let mailTest = null;
document.addEventListener('submit', async (event) => {
  const button = event.submitter;
  if (!button?.matches('[data-mail-test]')) return;
  event.preventDefault();
  if (mailTest) return mailTest.abort();
  const form = button.form;
  const result = form.querySelector('.mail-in-test');
  const show = (text, kind) => {
    result.textContent = text;
    result.className = `mail-in-test status ${kind}`;
    result.hidden = !text;
  };
  const body = new URLSearchParams(new FormData(form, button));
  mailTest = new AbortController();
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Cancel test';
  show('Signing in to the mailbox…', 'info');
  try {
    // (form.action would be the buttons named "action".)
    const res = await fetch(form.getAttribute('action'), {
      method: 'POST',
      headers: { 'X-Requested-With': 'snaffle' },
      body,
      signal: mailTest.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) show(data.message, 'ok');
    else show(data.error || `Test failed (${res.status}).`, 'error');
  } catch (err) {
    if (err.name === 'AbortError') show('Test cancelled.', 'warn');
    else show(`Test failed: ${err.message}`, 'error');
  } finally {
    mailTest = null;
    button.removeAttribute('aria-busy');
    button.textContent = 'Test connection';
  }
});

// --- icons ----------------------------------------------------------------------------------

/** An icon from the page's sprite (signed-in pages include one). */
function icon(name, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const el = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) el.setAttribute(k, v);
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#i-${name}`);
  el.append(use);
  return el;
}

function tile(color, iconName, size = 'md') {
  const el = document.createElement('span');
  el.className = `tile ${size}`;
  el.setAttribute('aria-hidden', 'true');
  if (color) el.dataset.color = color;
  el.append(icon(iconName || 'folder'));
  return el;
}

// --- folder dropdown: turns <div data-folder-select><select>…</select></div> into a list with
// each folder's tile. The select stays (hidden) and keeps the value, so forms and htmx work.

function enhanceFolderSelect(wrapper) {
  if (wrapper.classList.contains('enhanced')) return;
  const select = wrapper.querySelector('select');
  if (!select) return;
  wrapper.classList.add('enhanced');
  const label = select.getAttribute('aria-label') || 'Folder';
  // A menu (data-folder-select="menu"): the button always says what it does ("Move to folder"),
  // and choosing any folder fires change.
  const menu = wrapper.dataset.folderSelect === 'menu';
  if (menu) select.selectedIndex = -1;
  const listId = `ts-${Math.random().toString(36).slice(2, 9)}`;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ts-button';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', listId);
  const labelledBy = select.getAttribute('aria-labelledby');
  if (labelledBy) button.setAttribute('aria-labelledby', `${labelledBy} ${listId}-current`);
  else button.setAttribute('aria-label', label);

  const list = document.createElement('ul');
  list.className = 'ts-list';
  list.id = listId;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  list.hidden = true;

  const options = [...select.options].map((option, i) => {
    const li = document.createElement('li');
    li.className = option.dataset.new ? 'ts-option new' : 'ts-option';
    li.id = `${listId}-${i}`;
    li.setAttribute('role', 'option');
    li.dataset.value = option.value;
    const name = document.createElement('span');
    name.className = 'ts-label';
    name.textContent = option.textContent.trim();
    const check = icon('check');
    check.classList.add('ts-check');
    const note = document.createElement('span');
    note.className = 'ts-note';
    li.append(tile(option.dataset.color, option.dataset.icon), name, note, check);
    li.addEventListener('click', () => choose(i));
    list.append(li);
    return li;
  });

  let active = -1;
  function render() {
    if (menu) {
      const text = document.createElement('span');
      text.className = 'ts-label';
      text.textContent = label;
      button.replaceChildren(icon(wrapper.dataset.menuIcon || 'folder'), text);
      return;
    }
    const option = select.options[select.selectedIndex] ?? select.options[0];
    const current = document.createElement('span');
    current.className = 'ts-label';
    current.id = `${listId}-current`;
    current.textContent = option.textContent.trim();
    button.replaceChildren(tile(option.dataset.color, option.dataset.icon), current, icon('chevron-down'));
    options.forEach((li, i) => li.setAttribute('aria-selected', String(i === select.selectedIndex)));
  }
  // Options can be hidden (and given a note) while the page runs: call wrapper.refresh() after.
  wrapper.refresh = () => {
    options.forEach((li, i) => {
      li.hidden = select.options[i].hidden;
      li.querySelector('.ts-note').textContent = select.options[i].dataset.note || '';
    });
  };
  function setActive(i, step = 1) {
    const shown = (j) => j >= 0 && j < options.length && !options[j].hidden;
    let j = Math.max(0, Math.min(options.length - 1, i));
    while (j >= 0 && j < options.length && !shown(j)) j += step;
    if (!shown(j)) j = options.findIndex((li) => !li.hidden);
    if (j < 0) return;
    active = j;
    options.forEach((li, j) => li.classList.toggle('active', j === active));
    button.setAttribute('aria-activedescendant', options[active].id);
    options[active].scrollIntoView({ block: 'nearest' });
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
  function choose(i) {
    close();
    button.focus();
    if (select.selectedIndex === i && !menu) return;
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
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(active + step, step);
    } else if (event.key === 'Home' && isOpen) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === 'End' && isOpen) {
      event.preventDefault();
      setActive(options.length - 1, -1);
    } else if ((event.key === 'Enter' || event.key === ' ') && isOpen) {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation(); // only the list closes (in the selection bar, Escape also clears the ticks)
      close();
    } else if (event.key === 'Tab') {
      close();
    }
  });
  document.addEventListener('click', (event) => {
    if (!wrapper.contains(event.target)) close();
  });
  select.addEventListener('change', render);
  wrapper.append(button, list);
  render();
}

// --- folder colour and icon picker -------------------------------------------------------------

function initLookPickers(root) {
  root.querySelectorAll('[data-icon-search]').forEach((search) => {
    if (search.dataset.ready) return;
    search.dataset.ready = '1';
    const grid = document.getElementById(`${search.dataset.iconSearch}-icons`);
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      grid?.querySelectorAll('[data-icon-name]').forEach((label) => {
        label.hidden = q !== '' && !label.dataset.iconName.replace(/-/g, ' ').includes(q);
      });
    });
    // Enter in the search box shouldn't submit the form.
    search.addEventListener('keydown', (event) => event.key === 'Enter' && event.preventDefault());
  });
}

// The preview tile next to a folder's name follows the chosen colour and icon.
document.addEventListener('change', (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !['color', 'icon'].includes(input.name)) return;
  const form = input.closest('form');
  const preview = form?.querySelector('.look-preview');
  if (!preview) return;
  const color = form.querySelector('input[name=color]:checked')?.value;
  const iconName = form.querySelector('input[name=icon]:checked')?.value;
  if (color) preview.dataset.color = color;
  if (iconName) preview.replaceChildren(icon(iconName));
});

// Popovers (<details class="popover">): Cancel closes them, as does a click elsewhere or Escape.
document.addEventListener('click', (event) => {
  const cancel = event.target.closest('[data-close-popover]');
  if (cancel) cancel.closest('details').open = false;
  document.querySelectorAll('details.popover[open]').forEach((d) => {
    if (!d.contains(event.target)) d.open = false;
  });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  document.querySelectorAll('details.popover[open]').forEach((d) => {
    d.open = false;
    d.querySelector('summary')?.focus();
  });
});
document.addEventListener('toggle', (event) => {
  const d = event.target;
  if (d instanceof HTMLDetailsElement && d.classList.contains('popover') && d.open) {
    d.querySelector('input[name=name]')?.focus();
  }
}, true);

// --- choosing folders (FolderPicker): ticking a box keeps the list open; clicking a folder's name
// ticks it and closes the list. The chips follow the boxes; × takes a folder off. On the clip page
// (data-folder-picker="save") a change is saved when the list closes, or straight away for ×.

function renderPicked(picker) {
  const chips = picker.querySelector('.fp-chips');
  const boxes = [...picker.querySelectorAll('input[name=folders]:checked')];
  if (!boxes.length) {
    const none = document.createElement('span');
    none.className = 'muted fp-none';
    none.textContent = 'No folder';
    chips.replaceChildren(none);
    return;
  }
  chips.replaceChildren(...boxes.map((box) => {
    const chip = document.createElement('span');
    chip.className = 'folder-chip picked';
    chip.dataset.folder = box.value;
    const name = document.createElement('span');
    name.textContent = box.dataset.name;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'chip-x';
    x.title = 'Take out of this folder';
    x.setAttribute('aria-label', `Take out of ${box.dataset.name}`);
    x.append(icon('x', 12));
    chip.append(tile(box.dataset.color, box.dataset.icon, 'sm'), name, x);
    return chip;
  }));
}
function pickerState(picker) {
  return [...picker.querySelectorAll('input[name=folders]:checked')].map((b) => b.value).join(' ');
}
function savePicker(picker) {
  if (picker.dataset.folderPicker !== 'save') return;
  if (pickerState(picker) === picker.dataset.saved) return;
  picker.dataset.saved = pickerState(picker);
  picker.closest('form')?.requestSubmit();
}
function initPickers(root) {
  root.querySelectorAll('[data-folder-picker]').forEach((picker) => {
    if (picker.dataset.ready) return;
    picker.dataset.ready = '1';
    picker.dataset.saved = pickerState(picker);
    const details = picker.querySelector('details');
    details.addEventListener('toggle', () => {
      if (details.open) picker.querySelector('input[name=folders]')?.focus();
      else savePicker(picker);
    });
  });
}
document.addEventListener('click', (event) => {
  const x = event.target.closest?.('.folder-picker .chip-x');
  if (x) {
    const picker = x.closest('.folder-picker');
    const box = picker.querySelector(`input[name=folders][value="${x.closest('.picked').dataset.folder}"]`);
    if (box) box.checked = false;
    renderPicked(picker);
    savePicker(picker);
    return;
  }
  const name = event.target.closest?.('.folder-picker .fp-name');
  if (name) {
    // The label ticks the box; then close the list (after the change is seen).
    const details = name.closest('details');
    setTimeout(() => (details.open = false));
  }
});
document.addEventListener('change', (event) => {
  const box = event.target;
  if (box.name !== 'folders' || !box.closest?.('.folder-picker')) return;
  renderPicked(box.closest('.folder-picker'));
});
// "New folder…" in the list: Enter saves the form with it (the server creates it and adds it).
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.target.name !== 'new_folder' || !event.target.value.trim()) return;
  event.preventDefault();
  event.target.form?.requestSubmit();
});

// A folder's menu in the sidebar, and a user's Manage menu on the admin page, open below their
// button, placed in the window (they are fixed, so the sidebar's or the users table's scrolling
// doesn't cut them off), or above it near the bottom.
document.addEventListener('toggle', (event) => {
  const d = event.target;
  if (!(d instanceof HTMLDetailsElement) || !d.matches('.folder-menu, .user-menu') || !d.open) return;
  const list = d.querySelector('.folder-menu-list, .user-menu-body');
  const r = d.querySelector('summary').getBoundingClientRect();
  const below = r.bottom + 4 + list.offsetHeight <= window.innerHeight;
  list.style.top = `${below ? r.bottom + 4 : r.top - 4 - list.offsetHeight}px`;
  list.style.left = `${Math.max(8, r.right - list.offsetWidth)}px`;
}, true);

// New note with a web address: saved as a bookmark, so the title may be left empty (the site's
// name is used) and the button says what will be saved.
document.addEventListener('input', (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement) || !field.closest('[data-note-address]')) return;
  const form = field.form;
  const bookmark = !!field.value.trim();
  const title = form?.querySelector('[data-note-title]');
  if (title) title.required = !bookmark;
  const save = form?.querySelector('[data-note-save]');
  if (save) save.textContent = bookmark ? 'Save bookmark' : 'Save note';
});

// Admin page, a user's Manage menu: Delete permanently stays disabled until their name is typed
// (trimmed, any case, as the server checks it).
document.addEventListener('input', (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement) || !field.dataset.confirmName) return;
  const button = field.form?.querySelector('button[type=submit]');
  if (button) button.disabled = field.value.trim().toLowerCase() !== field.dataset.confirmName.toLowerCase();
});

// The folder dialog: New folder… in the sidebar (/folders/new), and a folder's menu, Edit folder…
// and Delete folder (/folders/<id>/edit), load it into #folder-dialog and open it. Saving or
// deleting comes back here; creating goes to the new folder.
document.addEventListener('click', async (event) => {
  const opener = event.target.closest?.('[data-folder-dialog]');
  if (!opener) return;
  const dialog = document.getElementById('folder-dialog');
  if (!dialog) return;
  opener.closest('details')?.removeAttribute('open');
  const res = await fetch(opener.dataset.folderDialog, { headers: { 'HX-Request': 'true' } });
  if (!res.ok) return;
  dialog.innerHTML = await res.text();
  dialog.querySelector('input[name=back]').value = location.pathname + location.search;
  dialog.showModal();
  const first = dialog.querySelector('.edit-step:not([hidden]) input[name=name], .delete-step:not([hidden]) [type=submit]');
  first?.focus();
  if (first instanceof HTMLInputElement) first.select();
});
document.addEventListener('click', (event) => {
  const dialog = event.target.closest?.('dialog.folder-dialog');
  if (!dialog) return;
  // Cancel, or a click on the backdrop (outside the dialog's box).
  const r = dialog.getBoundingClientRect();
  const outside = event.target === dialog && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom);
  if (event.target.closest('[data-close-dialog]') || outside) dialog.close();
});

// --- saved-page preview: show the page as it looks on a laptop, scaled to fit the card ---------
// Sites are responsive, so a card-width frame would get their tablet layout. On wide screens the
// frame renders at desktop width and is scaled down; on narrow ones (phones) it renders at the
// real width, so the site's own mobile layout stays readable.
const DESKTOP_WIDTH = 1280;
const SCALE_FROM = 700;
function fitSnapshot(viewport) {
  const frame = viewport.querySelector('iframe');
  if (!frame) return;
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  if (width < SCALE_FROM || width >= DESKTOP_WIDTH) {
    frame.style.width = '100%';
    frame.style.height = '100%';
    frame.style.transform = '';
    return;
  }
  const scale = width / DESKTOP_WIDTH;
  frame.style.width = `${DESKTOP_WIDTH}px`;
  frame.style.height = `${height / scale}px`;
  frame.style.transform = `scale(${scale})`;
}
function initSnapshots(root) {
  root.querySelectorAll('[data-snapshot-frame]').forEach((viewport) => {
    if (viewport.dataset.fitted) return;
    viewport.dataset.fitted = '1';
    fitSnapshot(viewport);
    new ResizeObserver(() => fitSnapshot(viewport)).observe(viewport);
  });
}

function enhance(root) {
  root.querySelectorAll('[data-folder-select]').forEach(enhanceFolderSelect);
  initLookPickers(root);
  initPickers(root);
  initSnapshots(root);
}
enhance(document);
// Rows and results that htmx swaps in.
document.addEventListener('htmx:load', (event) => enhance(event.detail.elt));

// --- export: the print page opens the print dialog (where "Save as PDF" is) ------------------
document.addEventListener('click', (event) => {
  if (event.target.closest?.('[data-print]')) window.print();
});
if (document.documentElement.hasAttribute('data-autoprint')) {
  window.addEventListener('load', () => setTimeout(() => window.print(), 100), { once: true });
}

// --- library: tick clips and notes, then move or delete them from the floating bar ------------

function updateSelection() {
  const bar = document.getElementById('bulk');
  if (!bar) return;
  const boxes = [...document.querySelectorAll('.item-check')];
  const n = boxes.filter((b) => b.checked).length;
  bar.hidden = n === 0;
  bar.querySelector('.selection-count').textContent = `${n} selected`;
  bar.querySelector('.bar-delete').dataset.confirm =
    `Delete ${n === 1 ? 'this clip or note' : `these ${n} clips and notes`}? This can't be undone.`;
  if (bar.hasAttribute('data-frees')) showFrees(bar, boxes.filter((b) => b.checked).map((b) => b.value));
  // "Remove from folder" lists only the folders the ticked items are in, with how many of them.
  const counts = new Map();
  for (const b of boxes) {
    if (!b.checked) continue;
    for (const id of (b.closest('.item')?.dataset.folders || '').split(' ').filter(Boolean)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const remove = bar.querySelector('.remove-menu');
  if (remove) {
    for (const option of remove.querySelector('select').options) {
      const c = counts.get(option.value) || 0;
      option.hidden = c === 0;
      option.dataset.note = n > 1 && c ? `${c} of ${n}` : '';
    }
    remove.refresh?.();
    remove.hidden = counts.size === 0;
  }
  const all = document.querySelector('.select-page');
  if (all) {
    all.checked = n > 0 && n === boxes.length;
    all.indeterminate = n > 0 && n < boxes.length;
  }
}
// Storage: the bar says what deleting the ticked items frees together. Asked of the server, as
// items can share files with each other; only the latest answer counts.
let freesAsked = 0;
async function showFrees(bar, ids) {
  const out = bar.querySelector('.selection-frees');
  const asked = ++freesAsked;
  if (!ids.length) return void (out.textContent = '');
  try {
    const res = await fetch(`/storage/frees?${ids.map((id) => `ids=${encodeURIComponent(id)}`).join('&')}`);
    const { label } = await res.json();
    if (asked !== freesAsked) return;
    out.textContent = `· frees ${label}`;
    const n = ids.length;
    bar.querySelector('.bar-delete').dataset.confirm =
      `Delete ${n === 1 ? 'this clip or note' : `these ${n} clips and notes`}? This frees ${label}. It can't be undone.`;
  } catch {
    if (asked === freesAsked) out.textContent = '';
  }
}
document.addEventListener('change', (event) => {
  const target = event.target;
  if (target.classList?.contains('select-page')) {
    document.querySelectorAll('.item-check').forEach((b) => (b.checked = target.checked));
    updateSelection();
  } else if (target.classList?.contains('item-check')) {
    updateSelection();
  } else if (target.closest?.('#bulk') && target.name === 'add_folder' && target.value === 'new') {
    // "New folder…": ask for its name in the bar.
    showBarNewFolder(target.form, true);
  } else if (target.closest?.('#bulk') && (target.name === 'add_folder' || target.name === 'remove_folder')) {
    // Chose a folder in "Add to folder" or "Remove from folder": do it straight away.
    const bar = target.form;
    bar.requestSubmit(bar.querySelector(target.name === 'add_folder' ? '.add-submit' : '.remove-submit'));
  }
});
function showBarNewFolder(bar, show) {
  const input = bar.querySelector('.bar-new-folder');
  const menu = bar.querySelector('[name=add_folder]').closest('.folder-select');
  input.hidden = !show;
  menu.hidden = show;
  if (show) {
    input.value = '';
    input.focus();
  } else {
    bar.querySelector('[name=add_folder]').selectedIndex = -1;
    menu.querySelector('.ts-button')?.focus();
  }
}
document.addEventListener('keydown', (event) => {
  const input = event.target;
  if (!input.classList?.contains('bar-new-folder')) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (input.value.trim()) input.form.requestSubmit(input.form.querySelector('.add-submit'));
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation(); // back to the menu, keeping the ticks
    showBarNewFolder(input.form, false);
  }
});
document.addEventListener('focusout', (event) => {
  const input = event.target;
  if (input.classList?.contains('bar-new-folder') && !input.hidden && !input.value.trim()) showBarNewFolder(input.form, false);
});
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('[data-clear-selection]')) return;
  document.querySelectorAll('.item-check').forEach((b) => (b.checked = false));
  updateSelection();
});
// Come back to the same list (the search box changes the address without reloading).
document.addEventListener('submit', (event) => {
  if (event.target.id === 'bulk') event.target.querySelector('[name=back]').value = location.pathname + location.search;
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.querySelector('.item-check:checked') && !document.querySelector('.ts-list:not([hidden])')) {
    document.querySelectorAll('.item-check').forEach((b) => (b.checked = false));
    updateSelection();
  }
});
document.addEventListener('htmx:afterSettle', updateSelection);
// Back/forward can restore ticked boxes.
window.addEventListener('pageshow', updateSelection);
updateSelection();

// --- library: reading pane ---------------------------------------------------------------------
// With the pane on (a remembered choice; wide screens only), a clip's title opens it beside the
// list. Its links and forms stay in the pane (hx-boost on #pane); saving or deleting refreshes
// the list.

const pane = document.getElementById('pane');
const PANE_KEY = 'snaffle:reading-pane';
const paneWide = matchMedia('(min-width: 1100px)');
const paneEmpty = pane?.innerHTML ?? '';
let paneItem = null;

function setPane(on) {
  document.documentElement.classList.toggle('pane-on', on);
  localStorage.setItem(PANE_KEY, on ? '1' : '0');
  document.querySelectorAll('.pane-toggle').forEach((b) => b.setAttribute('aria-pressed', String(on)));
  if (!on) railOpened = false;
  showRail();
  if (!on) closePane();
  else if (!paneItem) openFirstVisible();
}
/** Opening the pane shows the first row on screen, rather than an empty pane. */
function openFirstVisible() {
  if (!paneActive()) return;
  const rows = [...document.querySelectorAll('#results .item')];
  // The list scrolls by itself on wide screens: the first row showing in it.
  const top = Math.max(0, document.querySelector('#results .items')?.getBoundingClientRect().top ?? 0);
  const first = rows.find((r) => r.getBoundingClientRect().bottom > top) ?? rows[0];
  if (first) openInPane(first.id.slice(5));
}
const paneActive = () => !!pane && paneWide.matches && document.documentElement.classList.contains('pane-on');

function markRow() {
  document.querySelectorAll('#results .item[aria-current]').forEach((r) => r.removeAttribute('aria-current'));
  const row = paneItem && document.getElementById(`item-${paneItem}`);
  if (row) {
    row.setAttribute('aria-current', 'true');
    row.scrollIntoView({ block: 'nearest' });
  }
}
function openInPane(id) {
  paneItem = String(id);
  markRow();
  htmx.ajax('GET', `/items/${id}`, { target: '#pane', swap: 'innerHTML scroll:top' });
}
function closePane() {
  paneItem = null;
  markRow();
  if (pane) pane.innerHTML = paneEmpty;
}
/** Past the first or last row: the previous or next page of the list, opening its last or first row. */
function stepPage(dir) {
  const link = document.querySelector(`#results .pager a[rel=${dir > 0 ? 'next' : 'prev'}]`);
  if (!link) return;
  const href = link.href;
  htmx
    .ajax('GET', href, { source: document.querySelector('form.search'), target: '#results', select: '#results', swap: 'outerHTML' })
    .then(() => {
      history.pushState(null, '', href);
      const rows = [...document.querySelectorAll('#results .item')];
      const row = dir > 0 ? rows[0] : rows.at(-1);
      if (row) openInPane(row.id.slice(5));
    });
}
function reloadList() {
  // From the search form, so its hx-select-oob updates the count and the sidebar's folders too.
  htmx.ajax('GET', location.pathname + location.search, { source: document.querySelector('form.search'), target: '#results', select: '#results', swap: 'outerHTML' });
}

// The sidebar's folders as icons (a rail), for a wider list: remembered, like the pane. The
// class is set before the page draws (layout.tsx); this keeps it and the button in step.
// With the pane open in a narrow window (1100-1399 px) the sidebar is a rail by default; the
// button opens it out there until the pane closes, without changing the remembered choice.
const RAIL_KEY = 'snaffle:sidebar';
const railNarrow = matchMedia('(min-width: 1100px) and (max-width: 1399px)');
let railOpened = false;
const railByDefault = () => railNarrow.matches && document.documentElement.classList.contains('pane-on');
function showRail() {
  const on = railByDefault() ? !railOpened : localStorage.getItem(RAIL_KEY) === 'rail';
  document.documentElement.classList.toggle('sidebar-rail', on);
  document.querySelectorAll('.rail-toggle').forEach((b) => {
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Show folder names' : 'Folders as icons';
  });
}
document.querySelectorAll('.rail-toggle').forEach((b) => (b.hidden = false));
showRail();
railNarrow.addEventListener('change', showRail);
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('.rail-toggle')) return;
  if (railByDefault()) railOpened = !railOpened;
  else localStorage.setItem(RAIL_KEY, document.documentElement.classList.contains('sidebar-rail') ? 'full' : 'rail');
  showRail();
});

// The splitter between the list and the pane shares their width: the list's share is remembered
// (layout.tsx sets it before the page draws). Drag it, or arrow keys when focused (Home and End
// for the ends); double-click puts it back. Each side keeps the grid's minimum (app.css).
const SHARE_KEY = 'snaffle:list-share';
const split = document.querySelector('.pane-split');
const paneMins = () => (matchMedia('(max-width: 1399px)').matches ? [320, 440] : [340, 460]);
function splitWidths() {
  const list = document.querySelector('.home > .content')?.getBoundingClientRect().width ?? 0;
  return { list, total: list + (pane?.getBoundingClientRect().width ?? 0) };
}
function shareLimits(total) {
  const [minList, minPane] = paneMins();
  return [Math.min(0.5, minList / total), Math.max(0.5, 1 - minPane / total)];
}
function setShare(share) {
  const root = document.documentElement.style;
  if (share == null) {
    localStorage.removeItem(SHARE_KEY);
    root.removeProperty('--list-fr');
    root.removeProperty('--pane-fr');
  } else {
    const { total } = splitWidths();
    const [lo, hi] = shareLimits(total);
    const r = Math.round(Math.min(hi, Math.max(lo, share)) * 1000) / 1000;
    localStorage.setItem(SHARE_KEY, String(r));
    // In hundredths, as early.js: fr factors under 1 would leave space unused at a minimum.
    root.setProperty('--list-fr', `${Math.round(r * 1000) / 10}fr`);
    root.setProperty('--pane-fr', `${Math.round((1 - r) * 1000) / 10}fr`);
  }
  showShare();
}
function showShare() {
  const { list, total } = splitWidths();
  if (!split || !total) return;
  const [lo, hi] = shareLimits(total);
  split.setAttribute('aria-valuemin', String(Math.round(lo * 100)));
  split.setAttribute('aria-valuemax', String(Math.round(hi * 100)));
  split.setAttribute('aria-valuenow', String(Math.round((list / total) * 100)));
}
if (pane && split) {
  split.hidden = false;
  requestAnimationFrame(showShare);
  split.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    document.documentElement.classList.add('pane-dragging');
    const start = { x: event.clientX, ...splitWidths() };
    const move = (e) => setShare((start.list + e.clientX - start.x) / start.total);
    const end = () => {
      document.documentElement.classList.remove('pane-dragging');
      split.removeEventListener('pointermove', move);
      split.removeEventListener('pointerup', end);
      split.removeEventListener('pointercancel', end);
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', end);
    split.addEventListener('pointercancel', end);
  });
  split.addEventListener('dblclick', () => setShare(null));
  split.addEventListener('keydown', (event) => {
    const { list, total } = splitWidths();
    if (!total) return;
    const [lo, hi] = shareLimits(total);
    const step = event.shiftKey ? 0.1 : 0.02;
    const now = list / total;
    const to = { ArrowLeft: now - step, ArrowRight: now + step, Home: lo, End: hi }[event.key];
    if (to == null) return;
    event.preventDefault();
    setShare(to);
  });
  addEventListener('resize', showShare);
}

if (pane) {
  document.querySelectorAll('.pane-toggle').forEach((b) => (b.hidden = false));
  // On unless turned off in this browser: new browsers start with the pane.
  setPane(localStorage.getItem(PANE_KEY) !== '0');
  document.addEventListener('click', (event) => {
    if (event.target.closest('.pane-toggle')) return setPane(!document.documentElement.classList.contains('pane-on'));
    const step = event.target.closest('[data-pane-step]');
    if (step) {
      const rows = [...document.querySelectorAll('#results .item')];
      const at = rows.findIndex((r) => r.id === `item-${paneItem}`);
      const dir = Number(step.dataset.paneStep);
      const next = rows[at + dir];
      if (next) openInPane(next.id.slice(5));
      else stepPage(dir);
      return;
    }
    // Anywhere in a row opens it, except its own controls (tick box, site link, folder, "more words").
    const row = event.target.closest('#results .item');
    if (!row || !paneActive() || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    const control = event.target.closest('a, button, input, label, select');
    if (control && !control.classList.contains('item-title')) return;
    event.preventDefault();
    openInPane(row.id.slice(5));
  });
  // The pane's own requests: after a save or delete, the list shows the change.
  document.addEventListener('htmx:afterRequest', (event) => {
    if (!pane.contains(event.detail.elt) || !event.detail.successful) return;
    if (event.detail.requestConfig?.verb !== 'post') return;
    if (/\/delete$/.test(event.detail.pathInfo?.requestPath ?? '')) paneItem = null;
    reloadList();
  });
  document.addEventListener('htmx:afterSettle', (event) => {
    if (event.detail.target?.id === 'results') markRow();
  });
}

// Pictures and PDFs in notes: paste, drop or Add picture uploads the file (POST /assets) and puts
// its markdown at the cursor. It belongs to the note once the note is saved with it in.
{
  let uploads = 0;
  const sourceOf = (el) => el.closest('form')?.querySelector('textarea.md-source');
  const say = (textarea, message) => {
    const line = textarea.closest('form')?.querySelector('.md-error');
    if (line) line.textContent = message;
  };
  const replaceIn = (textarea, from, to) => {
    const at = textarea.value.indexOf(from);
    if (at < 0) return;
    const cursor = textarea.selectionStart;
    textarea.value = textarea.value.slice(0, at) + to + textarea.value.slice(at + from.length);
    const moved = cursor > at ? cursor + to.length - from.length : cursor;
    textarea.setSelectionRange(moved, moved);
  };
  const isFile = (f) => /^image\//.test(f.type) || f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  async function addPictures(textarea, files) {
    const pictures = [...files].filter(isFile);
    if (!pictures.length) return false;
    say(textarea, '');
    for (const file of pictures) {
      const token = `![Uploading ${++uploads}…]()`;
      const start = textarea.selectionStart;
      const before = textarea.value.slice(0, start);
      const gap = before && !before.endsWith('\n') ? '\n' : '';
      textarea.setRangeText(`${gap}${token}\n`, start, textarea.selectionEnd, 'end');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      const body = new FormData();
      body.append('file', file);
      try {
        const res = await fetch('/assets', { method: 'POST', body });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'The file could not be added.');
        replaceIn(textarea, token, data.markdown);
      } catch (err) {
        replaceIn(textarea, `${token}\n`, '');
        say(textarea, err.message || 'The file could not be added.');
      }
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }
  document.addEventListener('paste', (event) => {
    const textarea = event.target.closest?.('textarea.md-source');
    const files = event.clipboardData?.files;
    if (!textarea || !files?.length || ![...files].some(isFile)) return;
    event.preventDefault();
    addPictures(textarea, files);
  });
  document.addEventListener('dragover', (event) => {
    const textarea = event.target.closest?.('textarea.md-source');
    if (!textarea || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    textarea.classList.add('drop-target');
  });
  document.addEventListener('dragleave', (event) => event.target.classList?.remove('drop-target'));
  document.addEventListener('drop', (event) => {
    const textarea = event.target.closest?.('textarea.md-source');
    if (!textarea || !event.dataTransfer?.files.length) return;
    event.preventDefault();
    textarea.classList.remove('drop-target');
    textarea.focus();
    addPictures(textarea, event.dataTransfer.files);
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('.md-add-picture');
    if (button) button.parentElement.querySelector('.md-picture-file')?.click();
  });
  document.addEventListener('change', (event) => {
    if (!event.target.matches?.('.md-picture-file')) return;
    const textarea = sourceOf(event.target);
    if (textarea) addPictures(textarea, event.target.files).then(() => (event.target.value = ''));
  });
}

// Unsaved changes to a clip or note (title and note) are kept in this browser as a draft, so
// opening another item in the reading pane, or leaving the page, doesn't lose them. Coming back
// puts them back, in editing, with a line saying so. If the item was saved elsewhere since the
// draft began, the line warns instead and offers Saved / Mine (flip between the two), Keep mine,
// Save mine as a new note, and Discard mine. Save or Cancel ends the draft; list rows with one get
// a Draft badge. Drafts older than 30 days are dropped.
{
  const PREFIX = 'snaffle:draft:';
  const MAX_AGE = 30 * 24 * 3600 * 1000;
  const store = {
    get(id) {
      try {
        return JSON.parse(localStorage.getItem(PREFIX + id));
      } catch {
        return null;
      }
    },
    set(id, draft) {
      try {
        localStorage.setItem(PREFIX + id, JSON.stringify(draft));
      } catch {
        /* storage full or off: nothing kept */
      }
    },
    drop(id) {
      try {
        localStorage.removeItem(PREFIX + id);
      } catch {
        /* ignore */
      }
    },
  };
  // As the server keeps them: the title on one line, the note with plain line ends.
  const cleanTitle = (s) => s.replace(/\s+/g, ' ').trim();
  const cleanNote = (s) => s.replace(/\r\n?/g, '\n');
  const same = (a, b) => cleanTitle(a.title) === cleanTitle(b.title) && cleanNote(a.note) === cleanNote(b.note);
  /** A short fingerprint of the saved title and note: a draft remembers the one it began from. */
  function fingerprint({ title, note }) {
    const s = `${cleanTitle(title)}\u0000${cleanNote(note)}`;
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  /** The parts of an item's form; null outside a clip or note page (New note has no draft). */
  function partsOf(el) {
    const form = el?.closest?.('form.clip-head-form');
    const id = form?.closest('article.item-page[data-item]')?.dataset.item;
    const title = form?.querySelector('textarea[name=title]');
    const note = form?.querySelector('textarea[name=note]');
    if (!id || !title || !note) return null;
    return { form, id, title, note, field: note.closest('.note-field') };
  }
  const saved = (p) => ({ title: p.title.defaultValue, note: p.note.defaultValue });

  function markRows() {
    for (const row of document.querySelectorAll('#results .item')) {
      const has = !!store.get(row.id.slice(5));
      const badge = row.querySelector('.draft-badge');
      if (has && !badge) {
        const b = Object.assign(document.createElement('span'), { className: 'badge warn-badge item-kind draft-badge', textContent: 'Draft' });
        b.title = 'Unsaved changes in this browser';
        row.querySelector('.item-site')?.append(b);
      } else if (!has && badge) badge.remove();
    }
  }

  // Saving: shortly after typing stops, and at once before the pane or page changes.
  const timers = new Map();
  function keep(p) {
    clearTimeout(timers.get(p.form));
    timers.delete(p.form);
    if (p.form.dataset.draft === 'off' || p.form.classList.contains('draft-saved-view')) return;
    // The formatted editor tells the textarea of a change a moment later: ask it now.
    const editor = p.field?.snaffleEditor;
    if (editor && p.field.dataset.mode === 'formatted') {
      const markdown = editor.getMarkdown();
      if (markdown !== p.field.snaffleStartMarkdown) p.note.value = markdown;
    }
    const now = { title: p.title.value, note: p.note.value };
    if (same(now, saved(p))) store.drop(p.id);
    else {
      const old = store.get(p.id);
      store.set(p.id, { ...now, base: old?.base ?? fingerprint(saved(p)), at: Date.now() });
    }
    markRows();
  }
  function flush() {
    for (const form of document.querySelectorAll('form.clip-head-form.dirty[data-draft=on]')) {
      const p = partsOf(form);
      if (p) keep(p);
    }
  }
  document.addEventListener('input', (event) => {
    if (event.target.closest?.('.folder-picker')) return;
    const p = partsOf(event.target);
    if (!p || (event.target !== p.title && event.target !== p.note)) return;
    clearTimeout(timers.get(p.form));
    timers.set(p.form, setTimeout(() => keep(p), 400));
  });
  document.addEventListener('htmx:beforeRequest', flush);
  addEventListener('pagehide', flush);

  /** Ends the draft: Cancel, Discard. */
  function end(p) {
    clearTimeout(timers.get(p.form));
    timers.delete(p.form);
    p.form.dataset.draft = 'off';
    store.drop(p.id);
    markRows();
  }
  /** Shows the item as saved: through its Cancel link, so the pane stays the pane. */
  const reopen = (p) => p.form.querySelector('.save-row a.button')?.click();

  function button(label, action, className = 'small') {
    return Object.assign(document.createElement('button'), { type: 'button', className, textContent: label, value: action });
  }
  function line(conflict) {
    const box = document.createElement('div');
    box.className = `status ${conflict ? 'warn' : 'info'} draft-line`;
    box.setAttribute('role', 'status');
    const top = document.createElement('div');
    top.className = 'draft-top';
    const words = document.createElement('span');
    words.textContent = conflict ? 'This note was saved somewhere else after your draft.' : 'Your unsaved changes are back.';
    top.append(words);
    if (!conflict) {
      top.append(button('Discard', 'discard', 'link'));
      box.append(top);
      return box;
    }
    const which = document.createElement('span');
    which.className = 'view-switch draft-which';
    which.setAttribute('role', 'group');
    which.setAttribute('aria-label', 'Show');
    which.append(button('Saved', 'saved', ''), button('Mine', 'mine', ''));
    top.append(which);
    const actions = document.createElement('div');
    actions.className = 'draft-actions';
    const spacer = Object.assign(document.createElement('span'), { className: 'spacer' });
    actions.append(button('Keep mine', 'keep'), button('Save mine as a new note', 'copy'), spacer, button('Discard mine', 'discard', 'small quiet danger'));
    box.append(top, actions);
    return box;
  }

  function restore(root) {
    for (const form of root.querySelectorAll?.('form.clip-head-form') ?? []) {
      const p = partsOf(form);
      if (!p || form.dataset.draft) continue;
      form.dataset.draft = 'on';
      const draft = store.get(p.id);
      if (!draft || Date.now() - draft.at > MAX_AGE || same(draft, saved(p))) {
        if (draft) store.drop(p.id);
        continue;
      }
      const conflict = draft.base !== fingerprint(saved(p));
      p.title.value = draft.title;
      p.note.value = draft.note;
      p.field?.setAttribute('data-editing', '');
      form.classList.add('dirty');
      const box = line(conflict);
      (p.field?.closest('.clip-card') ?? p.field ?? p.title.closest('.clip-head')).before(box);
      if (conflict) show(p, 'mine');
    }
    markRows();
  }

  /** Saved / Mine: the saved title and note (as read), or the draft (editing). */
  function show(p, which) {
    const box = p.form.querySelector('.draft-line');
    for (const b of box.querySelectorAll('.draft-which button')) b.setAttribute('aria-pressed', String(b.value === which));
    const viewing = p.form.classList.contains('draft-saved-view');
    if (which === 'saved' && !viewing) {
      p.form.dataset.mineTitle = p.title.value;
      p.title.value = p.title.defaultValue;
      p.title.readOnly = true;
      p.field?.removeAttribute('data-editing');
      p.form.classList.add('draft-saved-view');
    } else if (which === 'mine' && viewing) {
      p.title.value = p.form.dataset.mineTitle ?? p.title.value;
      p.title.readOnly = false;
      p.field?.setAttribute('data-editing', '');
      p.form.classList.remove('draft-saved-view');
    }
  }

  async function saveAsNew(p, b) {
    show(p, 'mine');
    // The formatted editor keeps the textarea up to date as it changes.
    const body = new FormData(p.form);
    body.set('title', `${cleanTitle(p.title.value) || 'Untitled note'} (my draft)`);
    body.set('note', p.note.value);
    b.disabled = true;
    try {
      const res = await fetch('/notes', { method: 'POST', body, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error();
      const { id, url } = await res.json();
      end(p);
      if (pane?.contains(p.form)) {
        reloadList();
        openInPane(id);
      } else location.assign(url);
    } catch {
      b.disabled = false;
      b.closest('.draft-line').querySelector('.draft-top span').textContent = "Your draft couldn't be saved as a new note. It's still here: try again.";
    }
  }

  document.addEventListener('click', (event) => {
    const p = partsOf(event.target);
    if (!p) return;
    if (event.target.closest('.save-row a.button')) return end(p);
    const b = event.target.closest('.draft-line button');
    if (!b) return;
    if (b.value === 'saved' || b.value === 'mine') return show(p, b.value);
    if (b.value === 'keep') {
      show(p, 'mine');
      const draft = store.get(p.id);
      if (draft) store.set(p.id, { ...draft, base: fingerprint(saved(p)) });
      b.closest('.draft-line').remove();
      return;
    }
    if (b.value === 'copy') return saveAsNew(p, b);
    if (b.value === 'discard') {
      if (b.closest('.status.warn') && !confirm("Discard your draft? It can't be recovered.")) return;
      end(p);
      reopen(p);
    }
  });

  // While Saved shows, Save (Enter, Cmd or Ctrl + Enter) would mix the two: it goes back to Mine
  // instead. Deleting the item drops its draft.
  document.addEventListener('submit', (event) => {
    const p = partsOf(event.target);
    if (!p) return;
    if (/\/delete$/.test(event.submitter?.formAction ?? '')) return end(p);
    if (!p.form.classList.contains('draft-saved-view')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    show(p, 'mine');
  }, true);

  // Old drafts go; a draft that's back in its form shows; rows show which items have one.
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX)) continue;
      const at = store.get(key.slice(PREFIX.length))?.at;
      if (!at || Date.now() - at > MAX_AGE) localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
  restore(document);
  document.addEventListener('htmx:load', (event) => restore(event.target));
  document.addEventListener('htmx:afterSettle', (event) => {
    if (event.detail.target?.id === 'results') markRows();
  });
}

// Notes: the formatted (WYSIWYG) editor, editor.js, loaded the first time a note is edited (or
// straight away when the note field starts in editing, as on New note). Until it loads, and if it
// can't, the markdown textarea works as before. The Formatted / Markdown switch shows once loaded.
{
  const started = new WeakMap();
  function startEditor(field, focus) {
    if (!field?.dataset.editorSrc) return;
    if (!started.has(field)) {
      started.set(field, (async () => {
        const css = field.dataset.editorCss;
        if (css && !document.querySelector(`link[href="${css}"]`)) {
          const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: css });
          document.head.append(link);
        }
        const editor = await import(field.dataset.editorSrc);
        await editor.mount(field);
        field.snaffleModule = editor;
        // What it starts with, so a draft only takes the editor's markdown once it has changed.
        field.snaffleStartMarkdown = field.snaffleEditor?.getMarkdown();
      })().catch((err) => console.error('The formatted editor could not start', err)));
    }
    if (focus) started.get(field).then(() => field.querySelector('.ProseMirror')?.focus());
  }
  document.addEventListener('click', (event) => {
    const edit = event.target.closest?.('.note-edit');
    if (edit) startEditor(edit.closest('.note-field'), true);
    const mode = event.target.closest?.('[data-md-mode]');
    if (mode) {
      const field = mode.closest('.note-field');
      field?.snaffleModule?.setMode(field, mode.dataset.mdMode);
    }
  });
  const autostart = (root) => root.querySelectorAll?.('.note-field[data-editor-src][data-editing]').forEach((f) => startEditor(f));
  autostart(document);
  document.addEventListener('htmx:load', (event) => autostart(event.target));
}

// A note's PDFs: the panel's switch shows another PDF in the frame (its links work without this);
// a chip in the note shows its PDF there too, rather than opening it, when there's a frame to show
// it in (not on phones and tablets).
{
  const framed = () => !matchMedia('(hover: none) and (pointer: coarse)').matches;
  function showPdf(panel, id) {
    const tab = panel.querySelector(`[data-pdf-tab="${id}"]`);
    if (tab) {
      for (const t of panel.querySelectorAll('[data-pdf-tab]')) t.toggleAttribute('aria-current', t === tab);
      tab.setAttribute('aria-current', 'page');
      const frame = panel.querySelector('.pdf-frame iframe');
      frame.src = tab.dataset.src;
      frame.title = tab.textContent.trim();
      for (const a of panel.querySelectorAll('[data-pdf-open]')) a.href = tab.dataset.src;
      panel.querySelector('[data-pdf-download]').href = tab.dataset.download;
      panel.querySelector('[data-pdf-name]').textContent = tab.textContent.trim();
      panel.querySelector('[data-pdf-facts]').textContent = tab.dataset.facts;
    }
    markChips(panel);
  }
  function markChips(panel) {
    const current = panel.querySelector('[data-pdf-tab][aria-current]')?.dataset.pdfTab
      ?? panel.querySelector('.pdf-frame iframe')?.src.split('/asset/')[1]?.split('?')[0];
    const note = panel.closest('.item-page')?.querySelector('.note-view');
    for (const chip of note?.querySelectorAll('.pdf-chip[data-pdf]') ?? []) chip.classList.toggle('current', chip.dataset.pdf === current);
  }
  document.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    const tab = event.target.closest?.('[data-pdf-tab]');
    if (tab) {
      event.preventDefault();
      showPdf(tab.closest('[data-pdf-panel]'), tab.dataset.pdfTab);
      return;
    }
    const chip = event.target.closest?.('.note-view .pdf-chip[data-pdf]');
    const panel = chip?.closest('.item-page')?.querySelector('[data-pdf-panel]');
    if (!chip || !panel || !framed()) return;
    event.preventDefault();
    showPdf(panel, chip.dataset.pdf);
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const init = (root) => root.querySelectorAll?.('[data-pdf-panel]').forEach(markChips);
  init(document);
  document.addEventListener('htmx:load', (event) => init(event.target));
}

// Import from Evernote (/import). Each chosen file is the body of its own request, which the
// server reads as it arrives (nothing is stored whole); its reply is a line of JSON every few
// notes, then the result. Files go one after another.
(() => {
  const form = document.querySelector('form[data-import]');
  if (!form) return;
  const input = form.querySelector('input[type=file]');
  const chosen = form.querySelector('[data-import-chosen]');
  const drop = form.querySelector('[data-import-drop]');
  const nameField = form.querySelector('input[name=name]');
  const results = document.querySelector('[data-import-results]');
  const button = form.querySelector('[type=submit]');
  const radio = (v) => form.querySelector(`input[name=where][value=${v}]`);
  const size = (b) => (b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  let running = false;

  function showChosen() {
    const files = [...input.files];
    chosen.innerHTML = files.length
      ? files.map((f) => `<span><b>${esc(f.name)}</b> <span class="hint">· ${size(f.size)}</span></span>`).join('') +
        '<span class="hint">Choose others, or drop them here</span>'
      : '<b>Choose .enex files</b><span class="hint">or drop them here</span>';
    nameField.placeholder = files.length === 1 ? files[0].name.replace(/\.enex$/i, '') : 'Named after the file';
    nameField.disabled = files.length > 1;
  }
  input.addEventListener('change', showChosen);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer?.files.length) { input.files = e.dataTransfer.files; showChosen(); }
  });
  // Typing a name or ticking a folder picks that option.
  nameField.addEventListener('input', () => { radio('new').checked = true; });
  form.addEventListener('change', (e) => { if (e.target.name === 'folders' && e.target.checked) radio('existing').checked = true; });
  // Enter in the picker's "New folder…" doesn't start the import (elsewhere it saves the form).
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.name !== 'new_folder') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.target.value.trim()) radio('existing').checked = true;
  }, true);
  window.addEventListener('beforeunload', (e) => { if (running) e.preventDefault(); });

  function send(file, params, onLine) {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      let seen = 0;
      let last = null;
      const read = () => {
        const text = xhr.responseText;
        const end = text.lastIndexOf('\n') + 1;
        for (const line of text.slice(seen, end).split('\n')) {
          if (!line.trim()) continue;
          try { last = JSON.parse(line); onLine(last); } catch {}
        }
        seen = Math.max(seen, end);
      };
      xhr.open('POST', `/import/enex?${params}`);
      xhr.setRequestHeader('X-Snaffle-Import', '1');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => onLine({ sent: e.loaded, total: e.total });
      xhr.onprogress = read;
      xhr.onload = () => {
        read();
        if (!last?.done && !last?.error) {
          let message = 'The import failed.';
          try { message = JSON.parse(xhr.responseText).error || message; } catch {}
          last = { error: message };
        }
        resolve(last);
      };
      xhr.onerror = () => resolve({ error: 'The connection was lost. Notes imported so far are kept.', ...(last ?? {}) });
      xhr.send(file);
    });
  }

  function summary(r) {
    const total = (r.notes ?? 0) + (r.clips ?? 0);
    const into = r.folder ? ` into <b>${esc(r.folder.name)}</b>` : '';
    if (r.notes && r.clips) return `Imported ${plural(total, 'note', 'notes')}${into}: ${plural(r.notes, 'note', 'notes')} and ${plural(r.clips, 'web clip', 'web clips')}.`;
    return `Imported ${r.clips ? plural(r.clips, 'web clip', 'web clips') : plural(r.notes ?? 0, 'note', 'notes')}${into}.`;
  }

  function problems(list) {
    if (!list?.length) return '';
    const items = list.slice(0, 200).map((p) => `<li><b>${esc(p.title)}</b>: ${p.reasons.map(esc).join(' ')}</li>`).join('');
    const more = list.length > 200 ? `<li>…and ${list.length - 200} more.</li>` : '';
    return `<div class="flash notice">${plural(list.length, 'note needs', 'notes need')} a look:<ul>${items}${more}</ul></div>`;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const files = [...input.files];
    if (!files.length || running) return;
    const where = form.querySelector('input[name=where]:checked')?.value ?? 'new';
    running = true;
    button.disabled = true;
    results.innerHTML = '';
    let lastFolder = null;
    for (const file of files) {
      const params = new URLSearchParams({ where, file: file.name });
      if (where === 'new' && files.length === 1) params.set('name', nameField.value.trim());
      if (where === 'existing') {
        params.set('folders', [...form.querySelectorAll('input[name=folders]:checked')].map((b) => b.value).join(','));
        const fresh = form.querySelector('input[name=new_folder]')?.value.trim();
        if (fresh) params.set('new_folder', fresh);
      }
      const card = document.createElement('section');
      card.className = 'card stack import-job';
      card.innerHTML = `<div class="row"><b>${esc(file.name)}</b><span class="hint">${size(file.size)}</span><span class="spacer"></span><span class="hint" data-status>Uploading…</span></div>
        <div class="import-bar"><i></i></div>
        <p class="hint">Keep this page open until it finishes. If you leave, the notes imported so far are kept.</p>`;
      results.append(card);
      const status = card.querySelector('[data-status]');
      const bar = card.querySelector('.import-bar i');
      const r = await send(file, params, (m) => {
        if (m.sent != null) bar.style.width = `${Math.round((m.sent / (m.total || file.size)) * 100)}%`;
        const n = (m.notes ?? 0) + (m.clips ?? 0);
        if (m.bytes != null) status.textContent = `Reading notes: ${n}`;
      });
      if (r.folder) lastFolder = r.folder;
      card.innerHTML = `<div class="row"><b>${esc(file.name)}</b><span class="hint">${size(file.size)}</span></div>
        ${r.error ? `<div class="flash error">${esc(r.error)}</div>` : ''}
        ${(r.notes || r.clips || !r.error) ? `<div class="flash ok">${summary(r)}</div>` : ''}
        ${problems(r.problems)}`;
    }
    const actions = document.createElement('div');
    actions.className = 'row';
    actions.innerHTML = `${lastFolder ? `<a class="button primary" href="/?folder=${lastFolder.id}">Open ${esc(lastFolder.name)}</a>` : '<a class="button primary" href="/">Open the library</a>'}
      <button type="button" data-import-again>Import another file</button>`;
    results.append(actions);
    actions.querySelector('[data-import-again]').addEventListener('click', () => {
      results.innerHTML = '';
      input.value = '';
      nameField.value = '';
      showChosen();
      input.focus();
    });
    running = false;
    button.disabled = false;
    input.value = '';
    showChosen();
  });
})();
