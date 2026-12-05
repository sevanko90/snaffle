import '../../assets/ui.css';
import { api, getSettings, normaliseServerUrl, saveSettings } from '../../utils/settings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $<HTMLParagraphElement>('status');

function showStatus(text: string, kind: 'ok' | 'error') {
  status.hidden = false;
  status.className = `status ${kind}`;
  status.textContent = text;
}

function guessDevice() {
  const ua = navigator.userAgent;
  const browserName = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Browser';
  const os = /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browserName} on ${os}` : browserName;
}

async function render() {
  const s = await getSettings();
  const signedIn = Boolean(s.serverUrl && s.token);
  $('signed-in').hidden = !signedIn;
  $('sign-in').hidden = signedIn;
  if (signedIn) {
    $('current-server').textContent = s.serverUrl;
    $('current-user').textContent = s.username;
    $<HTMLAnchorElement>('open-site').href = s.serverUrl;
  } else {
    $<HTMLInputElement>('server').value = s.serverUrl;
    $<HTMLInputElement>('device').value ||= guessDevice();
  }
}

$('sign-in').addEventListener('submit', async (event) => {
  event.preventDefault();
  let serverUrl: string;
  try {
    serverUrl = normaliseServerUrl($<HTMLInputElement>('server').value);
  } catch {
    return showStatus('That server address is not valid.', 'error');
  }
  try {
    const res = await fetch(`${serverUrl}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: $<HTMLInputElement>('username').value,
        password: $<HTMLInputElement>('password').value,
        name: $<HTMLInputElement>('device').value,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { token?: string; username?: string; error?: string };
    if (!res.ok || !data.token) return showStatus(data.error ?? `Sign-in failed (${res.status})`, 'error');
    await saveSettings({ serverUrl, token: data.token, username: data.username ?? '' });
    $<HTMLInputElement>('password').value = '';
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

$('sign-out').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST', body: {} }).catch(() => {});
  await saveSettings({ token: '', username: '' });
  showStatus('Signed out.', 'ok');
  render();
});

render();
