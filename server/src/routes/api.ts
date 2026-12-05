import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { config } from '../config.ts';
import type { Env } from '../auth/middleware.ts';
import { requireApiToken } from '../auth/middleware.ts';
import { checkCredentials, createApiToken, deleteApiTokenByValue } from '../auth/users.ts';
import { clearFailures, isLockedOut, recordFailure } from '../auth/throttle.ts';
import { createClip } from '../store/items.ts';
import { createTheme, listThemes } from '../store/themes.ts';
import { parseThemeId } from './helpers.ts';

// JSON API used by the browser extension. Authenticated with a bearer token, never cookies,
// so allowing cross-origin calls from extension pages is safe.
export const apiRoutes = new Hono<Env>();

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

apiRoutes.post('/auth/token', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const username = str(body.username, 64).trim();
  const key = `user:${username.toLowerCase()}`;
  if (isLockedOut(key)) return c.json({ error: 'Too many failed attempts. Wait 15 minutes.' }, 429);
  const user = await checkCredentials(username, str(body.password, 1024));
  if (!user) {
    recordFailure(key);
    return c.json({ error: 'Wrong username or password.' }, 401);
  }
  clearFailures(key);
  return c.json({ token: createApiToken(user.id, str(body.name, 80) || 'Browser extension'), username: user.username });
});

apiRoutes.use('/*', async (c, next) => {
  if (c.req.path === '/api/auth/token') return next();
  return requireApiToken(c, next);
});

apiRoutes.get('/me', (c) => c.json({ username: c.var.user.username }));

apiRoutes.post('/auth/logout', (c) => {
  const token = (c.req.header('Authorization') ?? '').slice(7).trim();
  deleteApiTokenByValue(token);
  return c.json({ ok: true });
});

apiRoutes.get('/themes', (c) => c.json(listThemes().map((t) => ({ id: t.id, name: t.name }))));

apiRoutes.post('/themes', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const theme = createTheme(str(body.name, 120));
    return c.json({ id: theme.id, name: theme.name });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

apiRoutes.post(
  '/clips',
  bodyLimit({
    maxSize: config.maxClipBytes,
    onError: (c) => c.json({ error: `Page is too large to save (limit ${config.maxClipBytes / 1024 / 1024} MB).` }, 413),
  }),
  async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: 'Invalid request' }, 400);
    const url = str(body.url, 4096);
    if (!/^https?:\/\//i.test(url)) return c.json({ error: 'Only http and https pages can be clipped.' }, 400);

    let themeId = parseThemeId(body.themeId);
    const newTheme = str(body.newTheme, 120).trim();
    if (newTheme) themeId = createTheme(newTheme).id;

    const id = createClip({
      url,
      title: str(body.title, 500),
      note: str(body.note, 100_000),
      themeId,
      siteName: str(body.siteName, 200) || null,
      byline: str(body.byline, 200) || null,
      excerpt: str(body.excerpt, 1000) || null,
      text: str(body.text, 5_000_000),
      html: typeof body.html === 'string' ? body.html : null,
    });
    return c.json({ id, url: `${config.origin}/items/${id}` }, 201);
  },
);
