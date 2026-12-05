// Small progressive enhancements for the server-rendered pages.

// Confirm before submitting destructive forms: <form data-confirm="..."> or a submit button
// with data-confirm.
document.addEventListener('submit', (event) => {
  const message = event.submitter?.dataset.confirm || event.target.dataset?.confirm;
  if (message && !confirm(message)) event.preventDefault();
});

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
  if (event.key !== '/' || event.target.closest('input, textarea, select')) return;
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
  const file = document.getElementById('restore-file').files[0];
  if (!file) return show('Choose a backup file.', false);
  const button = event.target.querySelector('button');
  button.disabled = true;
  show(`Uploading and restoring ${(file.size / 1024 / 1024).toFixed(1)} MB…`, true);
  try {
    const res = await fetch('/setup/restore', {
      method: 'PUT',
      headers: { 'X-Requested-With': 'snaffle', 'Content-Type': 'application/gzip' },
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
