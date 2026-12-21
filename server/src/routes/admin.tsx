import { Hono, type Context } from 'hono';
import { requireAdmin, type Env } from '../auth/middleware.ts';
import { deleteUser, getUser, listUsers, setDisabled } from '../auth/users.ts';
import { createInvite, createResetLink, listInvites, revokeInvite } from '../auth/invites.ts';
import { createBackup } from '../backup.ts';
import { config } from '../config.ts';
import { log, logPath, logTail } from '../log.ts';
import fs from 'node:fs';
import { formatBytes } from '../views/util.ts';
import { accountsUsage, diskUsage, userUsage } from '../usage.ts';
import { AdminPage, type NewLink } from '../views/pages.tsx';
import { form, parseId } from './helpers.ts';
import { startMailIn, stopMailIn } from '../mailin/watcher.ts';
import { compactDatabase, databaseSpace } from '../userdata.ts';

// The admin (the server's first user) manages the server: invites, accounts, space and
// backups. Nothing here reads another user's clips: usage comes from file sizes on disk, and
// the database's own bookkeeping (empty space).

export const adminRoutes = new Hono<Env>();
adminRoutes.use('/admin', requireAdmin);
adminRoutes.use('/admin/*', requireAdmin);

function page(c: Context<Env>, extra: { newLink?: NewLink; error?: string; message?: string } = {}, status: 200 | 400 = 200) {
  const users = listUsers().map((u) => ({ ...u, usage: userUsage(u.id), space: databaseSpace(u.id) }));
  return c.html(
    <AdminPage
      user={c.var.user}
      users={users}
      invites={listInvites()}
      accountsBytes={accountsUsage()}
      disk={diskUsage()}
      logTail={logTail(100)}
      {...extra}
    />,
    status,
  );
}

adminRoutes.get('/admin', (c) => page(c, { message: c.req.query('done') ? 'Done.' : undefined }));

// --- invites ---------------------------------------------------------------------------------

adminRoutes.post('/admin/invites', async (c) => {
  const note = ((await form(c)).note ?? '').trim();
  const token = createInvite(c.var.user.id, note);
  return page(c, { newLink: { kind: 'invite', url: `${config.origin}/invite/${token}`, label: note ? `Invite for ${note}` : 'New invite' } });
});

adminRoutes.post('/admin/invites/:id/delete', (c) => {
  const id = parseId(c.req.param('id'));
  if (id) revokeInvite(id);
  return c.redirect('/admin?done=1');
});

// --- accounts --------------------------------------------------------------------------------

/** Another user's account (the admin manages their own from Settings). */
function otherUser(c: Context<Env>) {
  const user = getUser(parseId(c.req.param('id')) ?? 0);
  return user && user.id !== c.var.user.id ? user : undefined;
}

adminRoutes.post('/admin/users/:id/reset', (c) => {
  const user = otherUser(c);
  if (!user) return c.notFound();
  const token = createResetLink(user.id);
  return page(c, { newLink: { kind: 'reset', url: `${config.origin}/reset/${token}`, label: `Password reset for ${user.username}` } });
});

adminRoutes.post('/admin/users/:id/disable', (c) => {
  const user = otherUser(c);
  if (!user) return c.notFound();
  setDisabled(user.id, true);
  stopMailIn(user.id);
  return page(c, { message: `${user.username} is disabled and has been signed out everywhere.` });
});

adminRoutes.post('/admin/users/:id/enable', (c) => {
  const user = otherUser(c);
  if (!user) return c.notFound();
  setDisabled(user.id, false);
  startMailIn(user.id);
  return page(c, { message: `${user.username} can sign in again. Their browser extensions need signing in again.` });
});

adminRoutes.post('/admin/users/:id/delete', async (c) => {
  const user = otherUser(c);
  if (!user) return c.notFound();
  const confirm = ((await form(c)).confirm ?? '').trim();
  if (confirm.toLowerCase() !== user.username.toLowerCase()) {
    return page(c, { error: `Type the username "${user.username}" exactly to delete the account.` }, 400);
  }
  stopMailIn(user.id);
  deleteUser(user.id);
  log.info(`Admin deleted user ${user.id}.`);
  return page(c, { message: `Deleted ${user.username} and all their data.` });
});

// Gives back the empty space deleted clips leave in each user's database.
adminRoutes.post('/admin/compact', (c) => {
  const before = listUsers().reduce((sum, u) => sum + userUsage(u.id).database, 0);
  for (const u of listUsers()) {
    try {
      compactDatabase(u.id);
    } catch (err) {
      log.warn(`Couldn't compact user ${u.id}'s database: ${(err as Error).message}`);
    }
  }
  const after = listUsers().reduce((sum, u) => sum + userUsage(u.id).database, 0);
  log.info(`Admin compacted the databases: ${before} bytes to ${after}.`);
  return page(c, { message: `Compacted the databases: ${formatBytes(Math.max(0, before - after)) || 'nothing'} given back.` });
});

// --- server log ------------------------------------------------------------------------------

adminRoutes.get('/admin/log', (c) => {
  let body = '';
  try {
    body = fs.readFileSync(logPath(), 'utf8');
  } catch {
    // no log yet
  }
  const date = new Date().toISOString().slice(0, 10);
  return c.body(body, 200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': `attachment; filename="snaffle-log-${date}.txt"`,
  });
});

// --- backup ----------------------------------------------------------------------------------

adminRoutes.get('/admin/backup', (c) => {
  const { stream, filename } = createBackup();
  c.header('Content-Type', 'application/gzip');
  c.header('Content-Disposition', `attachment; filename="${filename}"`);
  c.header('Cache-Control', 'no-store');
  return c.body(stream);
});
