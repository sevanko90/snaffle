import '../../assets/ui.css';
import { icon } from '../../utils/folderSelect';
import {
  addSlot,
  api,
  DEV_BUILD,
  getActiveSlot,
  getSettings,
  listSlots,
  LOCAL_DEFAULT_URL,
  normaliseServerUrl,
  removeSlot,
  saveSettings,
  serverLabel,
  type Slot,
} from '../../utils/settings';

// One card per server, each with its own sign-in. Clips go to the one chosen in the popup.

function guessDevice() {
  const ua = navigator.userAgent;
  const browserName = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Browser';
  const os = /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const name = os ? `${browserName} on ${os}` : browserName;
  return DEV_BUILD ? `${name} (dev)` : name;
}

function card(slot: Slot, index: number) {
  const template = document.getElementById('server-template') as HTMLTemplateElement;
  const root = (template.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
  document.getElementById('servers')!.append(root);

  const el = <T extends HTMLElement>(cls: string) => root.querySelector(`.${cls}`) as T;
  const form = el<HTMLFormElement>('sign-in');
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const status = el<HTMLParagraphElement>('status');

  el('remove').addEventListener('click', async () => {
    const s = await getSettings(slot);
    if (s.token) await api('/auth/logout', { method: 'POST', body: {}, slot }).catch(() => {});
    await removeSlot(slot);
    root.remove();
    renderAll();
  });

  function showStatus(text: string, kind: 'ok' | 'error') {
    status.hidden = false;
    status.className = `status ${kind}`;
    status.textContent = text;
  }

  async function render() {
    const s = await getSettings(slot);
    const signedIn = Boolean(s.serverUrl && s.token);
    el('slot-name').textContent = serverLabel(s);
    const slots = await listSlots();
    el('remove').hidden = slots.length <= 1;
    el('active-badge').hidden = slots.length <= 1 || (await getActiveSlot()) !== slot;
    el('signed-in').hidden = !signedIn;
    form.hidden = signedIn;
    if (signedIn) {
      el('current-user').textContent = s.username;
      const site = el<HTMLAnchorElement>('open-site');
      site.href = s.serverUrl;
      site.textContent = `${new URL(s.serverUrl).host} ↗`;
    } else {
      // Development builds suggest a local server for any server after the first.
      input('server').value = s.serverUrl || (DEV_BUILD && index > 0 ? LOCAL_DEFAULT_URL : '');
      input('device').value ||= guessDevice();
      updateOpenLink();
    }
  }

  // "Open ↗" beside the address, so you can check it's the right server before signing in.
  function updateOpenLink() {
    const link = el<HTMLAnchorElement>('server-open');
    try {
      link.href = normaliseServerUrl(input('server').value);
      link.hidden = !input('server').value.trim();
    } catch {
      link.hidden = true;
    }
  }
  input('server').addEventListener('input', updateOpenLink);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    let serverUrl: string;
    try {
      serverUrl = normaliseServerUrl(input('server').value);
    } catch {
      return showStatus('That server address is not valid.', 'error');
    }
    try {
      const res = await fetch(`${serverUrl}/api/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: input('username').value, password: input('password').value, name: input('device').value }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; username?: string; error?: string };
      if (!res.ok || !data.token) return showStatus(data.error ?? `Sign-in failed (${res.status})`, 'error');
      // Signing in to a different server starts afresh: the last folder belonged to the old one.
      const previous = await getSettings(slot);
      await saveSettings(
        { serverUrl, token: data.token, username: data.username ?? '', ...(previous.serverUrl !== serverUrl ? { lastFolderId: '', lastFolderIds: '' } : {}) },
        slot,
      );
      input('password').value = '';
      if (serverUrl.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(serverUrl)) {
        showStatus('Signed in. Warning: this server uses plain http, so clips and your token travel unencrypted.', 'error');
      } else {
        showStatus('Signed in. Click the toolbar icon (or Alt+Shift+S) on any page to clip it.', 'ok');
      }
      render();
    } catch {
      showStatus(`Can't reach ${serverUrl}. Check the address and that the server is running.`, 'error');
    }
  });

  el('sign-out').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST', body: {}, slot }).catch(() => {});
    await saveSettings({ token: '', username: '' }, slot);
    showStatus('Signed out.', 'ok');
    render();
  });

  render();
  return render;
}

const servers = document.getElementById('servers')!;
let renders: (() => Promise<void>)[] = [];
function renderAll() {
  for (const render of renders) render();
}

async function start() {
  servers.replaceChildren();
  renders = (await listSlots()).map((slot, i) => card(slot, i));
}

document.getElementById('add-server')!.addEventListener('click', async () => {
  await addSlot();
  await start();
  servers.lastElementChild?.querySelector<HTMLInputElement>('input[name=server]')?.focus();
});

document.getElementById('logo')!.append(icon('logo', 22));
start();
