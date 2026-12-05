import '../../assets/ui.css';
import { browser } from 'wxt/browser';
import { api, getSettings } from '../../utils/settings';
import type { ClipRequest, ClipResult } from '../../utils/messages';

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

async function init() {
  const settings = await getSettings();
  if (!settings.serverUrl || !settings.token) {
    $('setup').hidden = false;
    $('open-options').addEventListener('click', () => browser.runtime.openOptionsPage());
    return;
  }

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) {
    showStatus('Only web pages (http or https) can be clipped.', 'error');
    return;
  }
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
    showStatus((err as Error).message, 'error');
    if ((err as { status?: number }).status === 401) clipButton.disabled = true;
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
    showStatus('Saving page… (you can close this; the icon shows ✓ when done)', 'info');
    const request: ClipRequest = {
      type: 'clip',
      tabId: tab.id!,
      title: title.value,
      note: note.value,
      themeId: creating ? '' : themeSelect.value,
      newTheme: creating ? newTheme.value.trim() : '',
    };
    const result = (await browser.runtime.sendMessage(request)) as ClipResult;
    if (result.ok) {
      const extra = result.skipped ? ` (${result.skipped} images or fonts couldn't be saved)` : '';
      showStatus(`Clipped${extra}.`, 'ok', result.itemUrl);
      form.hidden = true;
    } else {
      showStatus(result.error, 'error');
      clipButton.disabled = false;
    }
  });
}

init();
