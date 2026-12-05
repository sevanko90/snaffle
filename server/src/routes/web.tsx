import { Hono } from 'hono';
import type { Env } from '../auth/middleware.ts';
import {
  checkCredentials,
  deleteApiToken,
  deleteOtherSessions,
  listApiTokens,
  setPassword,
} from '../auth/users.ts';
import { deletePasskey, finishRegistration, listPasskeys, startRegistration } from '../auth/passkeys.ts';
import {
  countAll,
  countUnthemed,
  createNote,
  deleteItems,
  getItem,
  moveItems,
  searchItems,
  updateItem,
  type ItemKind,
  type ThemeFilter,
} from '../store/items.ts';
import { createTheme, deleteTheme, getTheme, listThemes, updateTheme } from '../store/themes.ts';
import { readPage } from '../store/pages.ts';
import { createBackup } from '../backup.ts';
import { keySource } from '../crypto.ts';
import { config } from '../config.ts';
import { ItemRow, ItemRows } from '../views/components.tsx';
import { HomePage, ItemPage, NewNotePage, Results, SettingsPage, ThemesPage } from '../views/pages.tsx';
import { passkeysAvailable } from './auth.tsx';
import { form, isHtmx, parseId, parseThemeId } from './helpers.ts';

export const webRoutes = new Hono<Env>();

const PAGE_SIZE = 50;

// --- search / browse -------------------------------------------------------------------------

function listParams(query: Record<string, string>) {
  const q = (query.q ?? '').trim();
  const themeParam = query.theme === 'none' ? 'none' : parseId(query.theme) ? String(parseId(query.theme)) : '';
  const theme: ThemeFilter = themeParam === 'none' ? null : themeParam ? Number(themeParam) : undefined;
  const kind = (['clip', 'note'] as const).includes(query.kind as ItemKind) ? (query.kind as ItemKind) : undefined;
  const offset = Math.max(0, Number(query.offset) || 0);
  return { q, themeParam, theme, kind, offset };
}

function moreUrl(p: ReturnType<typeof listParams>) {
  const s = new URLSearchParams();
  if (p.q) s.set('q', p.q);
  if (p.themeParam) s.set('theme', p.themeParam);
  if (p.kind) s.set('kind', p.kind);
  s.set('offset', String(p.offset + PAGE_SIZE));
  return `/items/more?${s}`;
}

webRoutes.get('/', (c) => {
  const p = listParams(c.req.query());
  const themes = listThemes();
  const { items, hasMore } = searchItems({ query: p.q, theme: p.theme, kind: p.kind, limit: PAGE_SIZE });
  const nextUrl = moreUrl(p);
  if (isHtmx(c)) return c.html(<Results themes={themes} items={items} hasMore={hasMore} nextUrl={nextUrl} query={p.q} />);

  const themeName = typeof p.theme === 'number' ? getTheme(p.theme)?.name : undefined;
  const heading = p.theme === null ? 'No theme' : themeName ?? (p.q ? 'Search results' : 'Everything');
  return c.html(
    <HomePage
      user={c.var.user}
      themes={themes}
      total={countAll()}
      unthemed={countUnthemed()}
      query={p.q}
      themeParam={p.themeParam}
      kind={p.kind ?? ''}
      heading={heading}
      items={items}
      hasMore={hasMore}
      nextUrl={nextUrl}
    />,
  );
});

webRoutes.get('/items/more', (c) => {
  const p = listParams(c.req.query());
  const { items, hasMore } = searchItems({ query: p.q, theme: p.theme, kind: p.kind, limit: PAGE_SIZE, offset: p.offset });
  return c.html(<ItemRows items={items} themes={listThemes()} hasMore={hasMore} nextUrl={moreUrl(p)} />);
});

// --- items -----------------------------------------------------------------------------------

webRoutes.get('/items/:id', (c) => {
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  if (!item) return c.notFound();
  return c.html(<ItemPage user={c.var.user} item={item} themes={listThemes()} message={c.req.query('saved') ? 'Saved.' : undefined} />);
});

webRoutes.post('/items/:id', async (c) => {
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  if (!item) return c.notFound();
  const f = await form(c);
  updateItem(item.id, { title: f.title ?? item.title, note: f.note ?? '' });
  moveItems([item.id], parseThemeId(f.theme));
  return c.redirect(`/items/${item.id}?saved=1`);
});

/** Move from a list row: returns the updated row. */
webRoutes.post('/items/:id/move', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id || !getItem(id)) return c.notFound();
  const f = await form(c);
  moveItems([id], parseThemeId(f.theme));
  const row = rowFor(id);
  return c.html(row ? <ItemRow item={row} themes={listThemes()} /> : '');
});

webRoutes.post('/items/:id/delete', (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.notFound();
  const themeId = getItem(id)?.theme_id;
  deleteItems([id]);
  if (isHtmx(c)) return c.html('');
  return c.redirect(themeId ? `/?theme=${themeId}` : '/');
});

/** The saved snapshot. Untrusted HTML: sandboxed so nothing in it runs as this site. */
webRoutes.get('/items/:id/page', (c) => {
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  const html = item?.page_file ? readPage(item.page_file) : null;
  if (!html) return c.notFound();
  const withBase = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}<base target="_blank">`);
  c.header(
    'Content-Security-Policy',
    [
      'sandbox allow-popups allow-popups-to-escape-sandbox',
      "default-src 'none'",
      'img-src data: blob: https: http:',
      "style-src 'unsafe-inline' data: https: http:",
      'font-src data: https: http:',
      'media-src data: https: http:',
      "frame-ancestors 'self'",
    ].join('; '),
  );
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.html(withBase);
});

/** One item in list-row form, for re-rendering a row after a change. */
function rowFor(id: number) {
  const item = getItem(id);
  if (!item) return undefined;
  return {
    id: item.id,
    kind: item.kind,
    theme_id: item.theme_id,
    theme_name: item.theme_id ? getTheme(item.theme_id)?.name ?? null : null,
    title: item.title,
    url: item.url,
    site_name: item.site_name,
    excerpt: item.excerpt,
    note: item.note.slice(0, 400),
    created_at: item.created_at,
    snippet: null,
  };
}

// --- notes -----------------------------------------------------------------------------------

webRoutes.get('/notes/new', (c) =>
  c.html(<NewNotePage user={c.var.user} themes={listThemes()} themeId={parseThemeId(c.req.query('theme'))} />),
);

webRoutes.post('/notes', async (c) => {
  const f = await form(c);
  if (!(f.title ?? '').trim()) {
    return c.html(<NewNotePage user={c.var.user} themes={listThemes()} themeId={parseThemeId(f.theme)} error="A title is required." />, 400);
  }
  const id = createNote({ title: f.title!, note: f.note ?? '', themeId: parseThemeId(f.theme) });
  return c.redirect(`/items/${id}`);
});

// --- themes ----------------------------------------------------------------------------------

webRoutes.get('/themes', (c) => c.html(<ThemesPage user={c.var.user} themes={listThemes()} />));

webRoutes.post('/themes', async (c) => {
  const f = await form(c);
  try {
    const theme = createTheme(f.name ?? '', f.description ?? '');
    return c.redirect(`/?theme=${theme.id}`);
  } catch (err) {
    return c.html(<ThemesPage user={c.var.user} themes={listThemes()} error={(err as Error).message} />, 400);
  }
});

webRoutes.post('/themes/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id || !getTheme(id)) return c.notFound();
  const f = await form(c);
  try {
    updateTheme(id, f.name ?? '', f.description ?? '');
    return c.html(<ThemesPage user={c.var.user} themes={listThemes()} message="Theme saved." />);
  } catch (err) {
    return c.html(<ThemesPage user={c.var.user} themes={listThemes()} error={(err as Error).message} />, 400);
  }
});

webRoutes.post('/themes/:id/delete', (c) => {
  const id = parseId(c.req.param('id'));
  if (id) deleteTheme(id);
  return c.redirect('/themes');
});

// --- settings --------------------------------------------------------------------------------

function settings(c: { var: Env['Variables'] }, extra: { error?: string; message?: string } = {}) {
  const user = c.var.user;
  return (
    <SettingsPage
      user={user}
      passkeys={listPasskeys(user.id)}
      tokens={listApiTokens(user.id)}
      passkeysAvailable={passkeysAvailable()}
      pendingKey={keySource === 'generated' ? config.encryptionKey : null}
      {...extra}
    />
  );
}

webRoutes.get('/settings', (c) => {
  const message = c.req.query('welcome')
    ? 'Account created. Add a passkey below if you like, then install the browser extension and sign in to it.'
    : c.req.query('done')
      ? 'Done.'
      : undefined;
  return c.html(settings(c, { message }));
});

webRoutes.post('/settings/password', async (c) => {
  const f = await form(c);
  const user = c.var.user;
  if (!(await checkCredentials(user.username, f.current ?? ''))) {
    return c.html(settings(c, { error: 'Current password is wrong.' }), 400);
  }
  try {
    await setPassword(user.id, f.password ?? '');
  } catch (err) {
    return c.html(settings(c, { error: (err as Error).message }), 400);
  }
  deleteOtherSessions(user.id, c.var.sessionToken);
  return c.html(settings(c, { message: 'Password changed. Other browsers have been signed out.' }));
});

webRoutes.get('/settings/backup', (c) => {
  const { stream, filename } = createBackup();
  c.header('Content-Type', 'application/gzip');
  c.header('Content-Disposition', `attachment; filename="${filename}"`);
  c.header('Cache-Control', 'no-store');
  return c.body(stream);
});

webRoutes.post('/settings/tokens/:id/delete', (c) => {
  const id = parseId(c.req.param('id'));
  if (id) deleteApiToken(c.var.user.id, id);
  return c.redirect('/settings?done=1');
});

webRoutes.post('/settings/passkeys/:id/delete', (c) => {
  deletePasskey(c.var.user.id, c.req.param('id'));
  return c.redirect('/settings?done=1');
});

webRoutes.post('/settings/passkeys/options', async (c) => {
  if (!passkeysAvailable()) return c.json({ error: 'Passkeys need HTTPS. Set PUBLIC_URL.' }, 400);
  return c.json(await startRegistration(c.var.user));
});

webRoutes.post('/settings/passkeys/verify', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { key?: string; response?: unknown; name?: string };
  try {
    await finishRegistration(c.var.user, body.key ?? '', body.response, body.name ?? '');
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});
