import { Hono, type Context } from 'hono';
import { log } from '../log.ts';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
import { config } from '../config.ts';
import { checkCredentials, createUser, validateNewUser } from '../auth/users.ts';
import { claimInvite, inviteIsValid, recordInviteUser, resetLinkUser, useResetLink } from '../auth/invites.ts';
import { checkSetupCode, checkSetupSession, finishSetup, needsSetup, startSetupSession } from '../auth/setup.ts';
import { restoreBackup, RestoreError } from '../backup.ts';
import { startAllMailIn } from '../mailin/watcher.ts';
import { persistDatabase } from '../db.ts';
import { keySource } from '../crypto.ts';
import { clearFailures, isLockedOut, recordFailure } from '../auth/throttle.ts';
import { endSession, startSession } from '../auth/middleware.ts';
import { finishLogin, startLogin } from '../auth/passkeys.ts';
import { InvitePage, LoginPage, ResetPage, SetupCodePage, SetupPage } from '../views/pages.tsx';
import { form, safeNext } from './helpers.ts';

export const authRoutes = new Hono();

const clientIp = (c: Parameters<typeof getConnInfo>[0]) => {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
};

authRoutes.get('/login', (c) => {
  if (needsSetup()) return c.redirect('/setup');
  const message = c.req.query('restored') ? 'Backup restored. Sign in with the username and password from your old server.' : undefined;
  return c.html(<LoginPage next={safeNext(c.req.query('next'))} message={message} />);
});

// --- first-run setup ------------------------------------------------------------------------
// Step 1: enter the one-time code from the server log. Step 2 (setup-session cookie): see the
// encryption key, then create the account or restore a backup.

const SETUP_COOKIE = 'snaffle_setup';
const hasSetupSession = (c: Context) => checkSetupSession(getCookie(c, SETUP_COOKIE));

function setupStep2(c: Context, extra: { error?: string; username?: string } = {}, status: 200 | 400 = 200) {
  return c.html(<SetupPage encryptionKey={config.encryptionKey} keyGenerated={keySource === 'generated'} {...extra} />, status);
}

authRoutes.get('/setup', (c) => {
  if (!needsSetup()) return c.redirect('/login');
  return hasSetupSession(c) ? setupStep2(c) : c.html(<SetupCodePage />);
});

authRoutes.post('/setup/code', async (c) => {
  if (!needsSetup()) return c.redirect('/login');
  const f = await form(c);
  const ipKey = `setup:${clientIp(c)}`;
  if (isLockedOut(ipKey, 'setup')) return c.html(<SetupCodePage error="Too many wrong setup codes. Wait 15 minutes." />, 429);
  if (!checkSetupCode(f.code ?? '')) {
    recordFailure(ipKey, 'setup');
    return c.html(
      <SetupCodePage error="That setup code isn't right. Check the server log; the code changes each time the server restarts." />,
      401,
    );
  }
  clearFailures(ipKey, 'setup');
  setCookie(c, SETUP_COOKIE, startSetupSession(), {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'Strict',
    path: '/setup',
    maxAge: 30 * 60,
  });
  return c.redirect('/setup');
});

authRoutes.post('/setup', async (c) => {
  if (!needsSetup()) return c.redirect('/login');
  if (!hasSetupSession(c)) return c.redirect('/setup');
  const f = await form(c);
  if (f.saved_key !== 'yes') return setupStep2(c, { error: 'Confirm you have saved the encryption key.', username: f.username }, 400);
  if ((f.password ?? '') !== (f.password2 ?? '')) return setupStep2(c, { error: "The passwords don't match.", username: f.username }, 400);
  try {
    validateNewUser(f.username ?? '', f.password ?? ''); // before anything is written to disk
    persistDatabase(); // first write to disk happens now, encrypted with the key just shown
    const user = await createUser(f.username ?? '', f.password ?? '', { onlyIfFirst: true });
    finishSetup();
    deleteCookie(c, SETUP_COOKIE, { path: '/setup' });
    log.info(`Setup complete: created the admin account "${user.username}".`);
    startSession(c, user.id);
    return c.redirect('/settings?welcome=1');
  } catch (err) {
    return setupStep2(c, { error: (err as Error).message, username: f.username }, 400);
  }
});

authRoutes.post('/login', async (c) => {
  const f = await form(c);
  const next = safeNext(f.next);
  const username = (f.username ?? '').trim();
  const keys = [`ip:${clientIp(c)}`, `user:${username.toLowerCase()}`];
  if (isLockedOut(...keys)) {
    return c.html(<LoginPage error="Too many failed attempts. Wait 15 minutes and try again." next={next} />, 429);
  }
  const user = await checkCredentials(username, f.password ?? '');
  if (!user) {
    recordFailure(...keys);
    return c.html(<LoginPage error="Wrong username or password." next={next} />, 401);
  }
  clearFailures(...keys);
  startSession(c, user.id);
  return c.redirect(next);
});

// Restore a backup instead of creating an account. The file is the raw request body (sent by
// app.js), so large backups stream to disk rather than into memory. Needs the setup session
// from step 1, checked before any of the upload is read, plus a custom header, which can't be
// sent cross-site without a CORS preflight that this server never approves.
let restoring = false;
authRoutes.put('/setup/restore', async (c) => {
  if (!needsSetup()) return c.json({ error: 'This server already has an account. Restore only works on a new, empty server.' }, 409);
  if (!hasSetupSession(c) || c.req.header('X-Requested-With') !== 'snaffle') {
    return c.json({ error: 'Setup session expired. Reload the page and enter the setup code again.' }, 401);
  }
  if (keySource === 'generated') {
    return c.json({ error: "Set ENCRYPTION_KEY to your old server's key and restart before restoring." }, 400);
  }
  const body = c.req.raw.body;
  if (!body) return c.json({ error: 'No file was uploaded.' }, 400);
  if (restoring) return c.json({ error: 'A restore is already running.' }, 409);
  restoring = true;
  try {
    const { users } = await restoreBackup(body);
    finishSetup();
    startAllMailIn(); // mailboxes set up on the old server: turn email in off there
    deleteCookie(c, SETUP_COOKIE, { path: '/setup' });
    log.info(`Restored backup with ${users} accounts.`);
    return c.json({ ok: true, users });
  } catch (err) {
    if (err instanceof RestoreError) return c.json({ error: err.message }, 400);
    log.error('Restore failed', err);
    return c.json({ error: 'Restore failed. Check the server log.' }, 500);
  } finally {
    restoring = false;
  }
});

// --- joining with an invite -------------------------------------------------------------------

authRoutes.get('/invite/:token', (c) => {
  if (needsSetup()) return c.redirect('/setup');
  const token = c.req.param('token');
  return c.html(<InvitePage token={token} valid={inviteIsValid(token)} />);
});

authRoutes.post('/invite/:token', async (c) => {
  if (needsSetup()) return c.redirect('/setup');
  const token = c.req.param('token');
  if (!inviteIsValid(token)) return c.html(<InvitePage token={token} valid={false} />, 400);
  const f = await form(c);
  const again = (error: string) => c.html(<InvitePage token={token} valid error={error} username={f.username} />, 400);
  if ((f.password ?? '') !== (f.password2 ?? '')) return again("The passwords don't match.");
  try {
    // The invite is used up in the same transaction that creates the account.
    const user = await createUser(f.username ?? '', f.password ?? '', { inTransaction: () => claimInvite(token) });
    recordInviteUser(token, user.id);
    log.info(`New account "${user.username}" created from an invite.`);
    startSession(c, user.id);
    return c.redirect('/settings?welcome=1');
  } catch (err) {
    if (!inviteIsValid(token)) return c.html(<InvitePage token={token} valid={false} />, 400);
    return again((err as Error).message);
  }
});

// --- password reset link (made by the admin) ---------------------------------------------------

authRoutes.get('/reset/:token', (c) => {
  const token = c.req.param('token');
  return c.html(<ResetPage token={token} username={resetLinkUser(token)?.username ?? null} />);
});

authRoutes.post('/reset/:token', async (c) => {
  const token = c.req.param('token');
  const user = resetLinkUser(token);
  if (!user) return c.html(<ResetPage token={token} username={null} />, 400);
  const f = await form(c);
  if ((f.password ?? '') !== (f.password2 ?? '')) {
    return c.html(<ResetPage token={token} username={user.username} error="The passwords don't match." />, 400);
  }
  try {
    await useResetLink(token, f.password ?? '');
  } catch (err) {
    return c.html(<ResetPage token={token} username={user.username} error={(err as Error).message} />, 400);
  }
  startSession(c, user.id);
  return c.redirect('/');
});

authRoutes.post('/logout', (c) => {
  endSession(c);
  return c.redirect('/login');
});

// Passkey sign-in: the browser asks for options, the user picks a passkey, the browser posts
// the signed response back.
authRoutes.post('/auth/passkey/options', async (c) => {
  if (!passkeysAvailable()) return c.json({ error: 'Passkeys need HTTPS. Set PUBLIC_URL.' }, 400);
  return c.json(await startLogin());
});

authRoutes.post('/auth/passkey/verify', async (c) => {
  const ipKey = `ip:${clientIp(c)}`;
  if (isLockedOut(ipKey)) return c.json({ error: 'Too many failed attempts. Wait 15 minutes.' }, 429);
  const body = (await c.req.json().catch(() => ({}))) as { key?: string; response?: unknown; next?: string };
  try {
    const user = await finishLogin(body.key ?? '', body.response);
    clearFailures(ipKey);
    startSession(c, user.id);
    return c.json({ ok: true, next: safeNext(body.next) });
  } catch (err) {
    recordFailure(ipKey);
    return c.json({ error: (err as Error).message }, 400);
  }
});

/** WebAuthn only works on HTTPS origins, or plain http on localhost. */
export function passkeysAvailable() {
  return config.publicUrl.protocol === 'https:' || config.rpId === 'localhost';
}
