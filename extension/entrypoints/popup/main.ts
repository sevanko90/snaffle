import '../../assets/ui.css';
import { icon, tile } from '../../utils/folderSelect';
import { folderField, type PickerFolder } from '../../utils/folderField';
import { browser } from 'wxt/browser';
import { api, getActiveSlot, getSettings, listSlots, serverLabel, setActiveSlot, type Slot } from '../../utils/settings';
import { POPUP_PORT, type ClipDecision, type ClipProgress, type ClipRequest, type ClipResult, type LargeFile } from '../../utils/messages';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const form = $<HTMLFormElement>('clip-form');
const title = $<HTMLInputElement>('title');
const note = $<HTMLTextAreaElement>('note');
const clipButton = $<HTMLButtonElement>('clip');
const status = $<HTMLParagraphElement>('status');

function showStatus(text: string, kind: 'info' | 'ok' | 'error', link?: string) {
  $('progress').hidden = true;
  status.hidden = false;
  status.className = `status ${kind}`;
  status.textContent = text;
  if (link) {
    const a = document.createElement('a');
    a.href = link;
    a.target = '_blank';
    a.textContent = 'Open';
    status.append(' ', a);
  }
}

/** With more than one server: choose which one clips go to (each signed in separately). */
async function serverSwitch() {
  const slots = await listSlots();
  if (slots.length < 2) {
    const s = await getSettings();
    if (s.serverUrl) {
      $('server-name').textContent = new URL(s.serverUrl).host;
      $('server-name').hidden = false;
    }
    return;
  }
  const select = $<HTMLSelectElement>('server-select');
  const active = await getActiveSlot();
  for (const slot of slots) {
    const s = await getSettings(slot);
    const option = new Option(`${serverLabel(s)}${s.token ? '' : ' (not signed in)'}`, slot);
    if (s.token) option.title = `Signed in as ${s.username}`;
    select.add(option);
  }
  select.value = active;
  $('server-switch').hidden = false;
  select.addEventListener('change', async () => {
    await setActiveSlot(select.value as Slot);
    location.reload();
  });
}

/** The active server isn't signed in (or no longer accepts the sign-in): offer the options page. */
function needsSignIn(message?: string) {
  form.hidden = true;
  $('setup').hidden = false;
  if (message) $('setup-text').textContent = message;
  $('open-options').addEventListener('click', () => browser.runtime.openOptionsPage());
}

async function init() {
  $('logo').append(icon('logo', 20));
  await serverSwitch();
  const settings = await getSettings();
  // The name opens the website of the server clips go to (the one chosen, with several).
  if (settings.serverUrl) {
    const brand = $<HTMLAnchorElement>('brand');
    brand.href = settings.serverUrl;
    brand.title = `Open ${new URL(settings.serverUrl).host}`;
    const arrow = icon('external', 14);
    arrow.classList.add('open-site');
    brand.append(arrow);
  }
  if (!settings.serverUrl || !settings.token) {
    return needsSignIn((await listSlots()).length > 1 ? 'Sign in to this server first.' : undefined);
  }

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) {
    showStatus('Only web pages (http or https) can be clipped.', 'error');
    return;
  }
  // Clipping Snaffle itself would only save a copy of your own library.
  const ownServer = await snaffleServerFor(tab.url);
  if (ownServer) {
    showStatus(`This is your Snaffle server (${ownServer}), so there's nothing to clip here. Open a page you want to keep, then click Snaffle.`, 'info');
    return;
  }
  // Lets the background know this popup is open (to ask about large files) and when it closes.
  const port = browser.runtime.connect({ name: `${POPUP_PORT}${tab.id}` });
  port.onMessage.addListener((message: unknown) => {
    const p = message as ClipProgress;
    if (p?.type === 'progress' && clipButton.disabled) showProgress(p);
  });
  form.hidden = false;
  type ApiFolder = { id: number; name: string; color?: string; icon?: string; count?: number; lastUsed?: number | null; siteClips?: number };
  // Servers before 0.2 don't send a colour or icon: those folders show as grey folders. Before
  // 0.5 they don't say how folders are used: no suggestions then.
  const asPicked = (t: ApiFolder): PickerFolder => ({
    id: String(t.id), name: t.name, color: t.color ?? 'grey', icon: t.icon ?? 'folder',
    count: t.count, lastUsed: t.lastUsed, siteClips: t.siteClips,
  });
  const site = new URL(tab.url).hostname.replace(/^www\./, '');
  const picker = folderField($('folder-field'), {
    create: async (name) => asPicked(await api<ApiFolder>('/folders', { method: 'POST', body: { name } })),
  });
  title.value = tab.title ?? '';
  $('url').textContent = site;
  // The cursor starts in the note (the title is almost always the page's own). Browsers focus
  // a field of their own once the popup has opened, which can be after this: take it back then,
  // unless you've already moved to another field.
  note.focus();
  const takeFocus = () => {
    if (document.activeElement === document.body || document.activeElement === title) note.focus();
  };
  requestAnimationFrame(takeFocus);
  window.addEventListener('focus', takeFocus, { once: true });
  title.addEventListener('pointerdown', () => window.removeEventListener('focus', takeFocus), { once: true });

  try {
    const [folders, me] = await Promise.all([
      api<ApiFolder[]>(`/folders?site=${encodeURIComponent(site)}`),
      api<{ features?: string[] }>('/me').catch(() => ({ features: [] as string[] })),
    ]);
    // Servers before 0.3 keep one folder per clip.
    picker.setSingle(!me.features?.includes('several-folders'));
    picker.setFolders(folders.map(asPicked));
    // Start in the folders last used: handy when clipping a run of pages on one subject.
    // (Extension 0.3 kept one: lastFolderId.)
    picker.setChosen(settings.lastFolderIds ? settings.lastFolderIds.split(' ') : settings.lastFolderId ? [settings.lastFolderId] : []);
  } catch (err) {
    if ((err as { status?: number }).status === 401) return needsSignIn((err as Error).message);
    showStatus((err as Error).message, 'error');
  }

  // Clipping a page again: start in the folders its latest clip is in, if they still exist.
  // (Unless you've chosen some yourself in the meantime.)
  let folderPicked = false;
  picker.onChange(() => (folderPicked = true));
  showEarlierClips(tab.url).then((earlier) => {
    if (earlier === undefined || folderPicked) return;
    picker.setChosen(earlier.map((f) => String(f.id)));
  });

  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) form.requestSubmit();
  });

  // Clip page's arrow: a menu with Clip bookmark (a submit button of the same form).
  const more = $<HTMLButtonElement>('clip-more');
  const menu = $('clip-menu');
  more.append(icon('chevron-down', 14));
  $('bookmark-icon').replaceWith(icon('bookmark', 15));
  const showMenu = (open: boolean) => {
    menu.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
    if (!open) document.body.style.paddingBottom = '';
  };
  more.addEventListener('click', () => {
    showMenu(!!menu.hidden);
    if (menu.hidden) return;
    // It opens below the button; the popup grows to fit it rather than cutting it off.
    const short = menu.getBoundingClientRect().bottom + 8 - document.documentElement.scrollHeight;
    if (short > 0) document.body.style.paddingBottom = `${short}px`;
    $('clip-bookmark').focus();
  });
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !(event.target as Element).closest('.clip-split')) showMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault(); // the popup would close
      showMenu(false);
      more.focus();
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const bookmark = (event.submitter as HTMLElement | null)?.id === 'clip-bookmark';
    showMenu(false);
    clipButton.disabled = true;
    more.disabled = true;
    $('already').hidden = true; // the progress display takes over from here
    showProgress({ type: 'progress', phase: 'reading', done: 0, total: 0, bytes: 0 }, bookmark);
    const request: ClipRequest = {
      type: 'clip',
      tabId: tab.id!,
      title: title.value,
      note: note.value,
      folderIds: picker.chosen(),
      bookmark,
    };
    let result = (await browser.runtime.sendMessage(request)) as ClipResult;
    if (result.ok === 'choose') {
      form.hidden = true;
      const include = await chooseLarge(result.large);
      showProgress({ type: 'progress', phase: 'uploading', done: 0, total: 0, bytes: 0 });
      const decision: ClipDecision = { type: 'clip-decide', tabId: tab.id!, include };
      result = (await browser.runtime.sendMessage(decision)) as ClipResult;
    }
    if (result.ok === true && bookmark) {
      showStatus('Saved as a bookmark.', 'ok', result.itemUrl);
      form.hidden = true;
    } else if (result.ok === true) {
      const files = result.archived === 1 ? '1 file' : `${result.archived} files`;
      const extra = result.missing ? `; ${result.missing} part${result.missing === 1 ? '' : 's'} couldn't be archived (listed on the clip)` : '';
      showStatus(`Clipped with ${files}${extra}.`, 'ok', result.itemUrl);
      form.hidden = true;
    } else if (result.ok === false) {
      showStatus(result.error, 'error');
      form.hidden = false;
      clipButton.disabled = false;
      more.disabled = false;
      $('already').hidden = !$('already').hasChildNodes();
    }
  });
}

/** The progress bar: a moving bar while reading and uploading, a filling one for files. */
function showProgress(p: ClipProgress, bookmark = false) {
  status.hidden = true;
  const box = $('progress');
  box.hidden = false;
  const bar = box.querySelector('progress')!;
  const mb = p.bytes >= 100 * 1024 ? ` · ${(p.bytes / 1024 / 1024).toFixed(1)} MB` : '';
  let text: string;
  if (p.phase === 'files' && p.total) {
    text = `Saving files: ${p.done} of ${p.total}${mb}`;
    bar.max = p.total;
    bar.value = p.done;
  } else {
    text = bookmark ? 'Saving the bookmark…' : p.phase === 'uploading' ? `Uploading${mb}…` : 'Reading the page…';
    bar.removeAttribute('value'); // no value: the browser shows a moving "busy" bar
  }
  box.querySelector('.progress-text')!.textContent = text;
}

/** The name of the configured Snaffle server this page is on, if it's one of them. */
async function snaffleServerFor(url: string): Promise<string | null> {
  const origin = new URL(url).origin;
  for (const slot of await listSlots()) {
    const s = await getSettings(slot);
    if (s.serverUrl && new URL(s.serverUrl).origin === origin) return serverLabel(s);
  }
  return null;
}

type EarlierClips = {
  count: number;
  clips: {
    url: string;
    createdAt: number;
    /** From server 0.3: every folder the clip is in, the one it has been in longest first. */
    folders?: EarlierFolder[];
    /** Its (first) folder. */
    folder: EarlierFolder | null;
  }[];
};
type EarlierFolder = { id?: number; name: string; color: string; icon: string };

/**
 * If this page was clipped before, says when and where, and offers to open it. Clipping again still
 * saves a new copy. Returns the latest clip's folders (with ids), or undefined if not clipped.
 * Servers before 0.2.6 don't send the folder's id: those clips start in no folder.
 */
async function showEarlierClips(url: string): Promise<{ id: number }[] | undefined> {
  let found: EarlierClips;
  try {
    found = await api<EarlierClips>(`/clips?url=${encodeURIComponent(url)}`);
  } catch {
    return; // servers before 0.2.1 don't have this; not worth an error
  }
  const latest = found.clips[0];
  if (!latest) return;
  const date = new Date(latest.createdAt * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const box = $('already');
  const text = document.createElement('span');
  text.textContent = found.count > 1 ? `Clipped ${found.count} times, last on ${date}` : `Already clipped on ${date}`;
  box.replaceChildren(icon('check', 14), text);
  const folders = latest.folders ?? (latest.folder ? [latest.folder] : []);
  const first = folders[0];
  if (first) {
    // The first folder, then "+N" (hover for the others).
    const where = document.createElement('span');
    where.className = 'where';
    where.append(tile(first.color, first.icon), first.name);
    text.append(' in');
    box.append(where);
    const rest = folders.slice(1);
    if (rest.length) {
      const more = document.createElement('span');
      more.className = 'more-folders';
      more.textContent = `+${rest.length}`;
      more.title = rest.map((f) => f.name).join(', ');
      box.append(more);
    }
  }
  const open = document.createElement('a');
  open.href = latest.url;
  open.target = '_blank';
  open.textContent = 'Open';
  box.append(open);
  box.hidden = false;
  clipButton.textContent = 'Clip again';
  return folders.filter((f): f is EarlierFolder & { id: number } => f.id != null);
}

/** Shows the large files (unticked) and resolves with the refs the user ticked. */
function chooseLarge(large: LargeFile[]): Promise<string[]> {
  const largeForm = $<HTMLFormElement>('large-form');
  const list = $<HTMLUListElement>('large-list');
  status.hidden = true;
  list.replaceChildren(
    ...large.map((f) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = f.ref;
      label.append(box);
      if (f.mime.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = f.url;
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        label.append(img);
      }
      const info = document.createElement('span');
      const name = decodeURIComponent(new URL(f.url).pathname.split('/').pop() || f.url);
      const strong = document.createElement('strong');
      strong.textContent = `${(f.bytes / 1024 / 1024).toFixed(1)} MB`;
      info.append(strong, ` ${f.mime.split('/')[1] ?? f.mime} · `, name);
      info.title = f.url;
      label.append(info);
      li.append(label);
      return li;
    }),
  );
  largeForm.hidden = false;
  return new Promise((resolve) => {
    largeForm.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        largeForm.hidden = true;
        resolve([...list.querySelectorAll<HTMLInputElement>('input:checked')].map((b) => b.value));
      },
      { once: true },
    );
  });
}

init();
