import '../../assets/ui.css';
import { browser } from 'wxt/browser';
import { api, getActiveSlot, getSettings, listSlots, serverLabel, setActiveSlot, type Slot } from '../../utils/settings';
import { POPUP_PORT, type ClipDecision, type ClipRequest, type ClipResult, type LargeFile } from '../../utils/messages';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const NEW_THEME = '__new__';

const form = $<HTMLFormElement>('clip-form');
const title = $<HTMLInputElement>('title');
const themeSelect = $<HTMLSelectElement>('theme');
const newTheme = $<HTMLInputElement>('new-theme');
const note = $<HTMLTextAreaElement>('note');
const clipButton = $<HTMLButtonElement>('clip');
const status = $<HTMLParagraphElement>('status');

function showStatus(text: string, kind: 'info' | 'ok' | 'error', link?: string) {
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
  if (slots.length < 2) return;
  const select = $<HTMLSelectElement>('server-select');
  const active = await getActiveSlot();
  for (const slot of slots) {
    const s = await getSettings(slot);
    const who = s.token ? `${s.username} @ ` : '';
    select.add(new Option(`${who}${serverLabel(s)}${s.token ? '' : ' (not signed in)'}`, slot));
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
  await serverSwitch();
  const settings = await getSettings();
  if (!settings.serverUrl || !settings.token) {
    return needsSignIn((await listSlots()).length > 1 ? 'Sign in to this server first.' : undefined);
  }

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) {
    showStatus('Only web pages (http or https) can be clipped.', 'error');
    return;
  }
  // Lets the background know this popup is open (to ask about large files) and when it closes.
  browser.runtime.connect({ name: `${POPUP_PORT}${tab.id}` });
  form.hidden = false;
  title.value = tab.title ?? '';
  $('url').textContent = new URL(tab.url).hostname.replace(/^www\./, '');
  note.focus();

  try {
    const themes = await api<{ id: number; name: string }[]>('/themes');
    for (const t of themes) themeSelect.add(new Option(t.name, String(t.id)));
    themeSelect.add(new Option('New theme…', NEW_THEME));
    // Remember the last theme used: handy when clipping a run of pages on one subject.
    if (themes.some((t) => String(t.id) === settings.lastThemeId)) themeSelect.value = settings.lastThemeId;
  } catch (err) {
    if ((err as { status?: number }).status === 401) return needsSignIn((err as Error).message);
    showStatus((err as Error).message, 'error');
  }

  themeSelect.addEventListener('change', () => {
    newTheme.hidden = themeSelect.value !== NEW_THEME;
    if (!newTheme.hidden) newTheme.focus();
  });

  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) form.requestSubmit();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const creating = themeSelect.value === NEW_THEME;
    if (creating && !newTheme.value.trim()) {
      newTheme.focus();
      return;
    }
    clipButton.disabled = true;
    showStatus('Saving page… (if you close this, files over 5 MB are left out; the icon shows ✓ when done)', 'info');
    const request: ClipRequest = {
      type: 'clip',
      tabId: tab.id!,
      title: title.value,
      note: note.value,
      themeId: creating ? '' : themeSelect.value,
      newTheme: creating ? newTheme.value.trim() : '',
    };
    let result = (await browser.runtime.sendMessage(request)) as ClipResult;
    if (result.ok === 'choose') {
      form.hidden = true;
      const include = await chooseLarge(result.large);
      showStatus('Saving page…', 'info');
      const decision: ClipDecision = { type: 'clip-decide', tabId: tab.id!, include };
      result = (await browser.runtime.sendMessage(decision)) as ClipResult;
    }
    if (result.ok === true) {
      const files = result.archived === 1 ? '1 file' : `${result.archived} files`;
      const extra = result.missing ? `; ${result.missing} part${result.missing === 1 ? '' : 's'} couldn't be archived (listed on the clip)` : '';
      showStatus(`Clipped with ${files}${extra}.`, 'ok', result.itemUrl);
      form.hidden = true;
    } else if (result.ok === false) {
      showStatus(result.error, 'error');
      form.hidden = false;
      clipButton.disabled = false;
    }
  });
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
