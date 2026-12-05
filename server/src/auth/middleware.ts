import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { config } from '../config.ts';
import { needsSetup } from './setup.ts';
import { apiTokenUser, createSession, deleteSession, SESSION_DAYS, sessionUser, type User } from './users.ts';
import { runAs } from '../userdata.ts';

export type Env = { Variables: { user: User; sessionToken: string } };

export const SESSION_COOKIE = config.secureCookies ? '__Host-snaffle_session' : 'snaffle_session';

export function startSession(c: Context, userId: number) {
  const token = createSession(userId);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });
}

export function endSession(c: Context) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) deleteSession(token);
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: config.secureCookies });
}

/** Website pages: require a session cookie, otherwise redirect to /login. */
export const requireSession: MiddlewareHandler<Env> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const user = token ? sessionUser(token) : undefined;
  if (!user || !token) {
    if (needsSetup()) return c.redirect('/setup');
    if (c.req.header('HX-Request')) {
      c.header('HX-Redirect', '/login');
      return c.body(null, 401);
    }
    const back = c.req.method === 'GET' ? `?next=${encodeURIComponent(c.req.path + new URL(c.req.url).search)}` : '';
    return c.redirect(`/login${back}`);
  }
  c.set('user', user);
  c.set('sessionToken', token);
  // Everything after this runs as the signed-in user: the store sees only their data.
  await runAs(user.id, () => next());
};

/** Admin pages. Use after requireSession. Others get a plain 404, as if the page didn't exist. */
export const requireAdmin: MiddlewareHandler<Env> = async (c, next) => {
  if (c.var.user?.role !== 'admin') return c.notFound();
  await next();
};

/** Extension API: require "Authorization: Bearer <token>". */
export const requireApiToken: MiddlewareHandler<Env> = async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const user = token ? apiTokenUser(token) : undefined;
  if (!user) return c.json({ error: 'Not signed in. Sign in again from the extension options.' }, 401);
  c.set('user', user);
  await runAs(user.id, () => next());
};
