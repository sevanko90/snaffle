import { Hono } from 'hono';
import { log } from './log.ts';
import { STATIC } from './static.ts';
import { HTTPException } from 'hono/http-exception';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './auth/middleware.ts';
import { requireSession } from './auth/middleware.ts';
import { db } from './db.ts';
import { apiRoutes } from './routes/api.ts';
import { adminRoutes } from './routes/admin.tsx';
import { authRoutes } from './routes/auth.tsx';
import { assetRoutes, webRoutes } from './routes/web.tsx';
import { shareAdminRoutes, shareRoutes } from './routes/share.tsx';

const EXTENSION_ORIGIN = /^(chrome|moz|safari-web)-extension:\/\//;

export function createApp() {
  const app = new Hono<Env>();

  // Private site: ask search engines and AI crawlers to stay out. Everything except the
  // login and setup pages needs a session anyway; this keeps those out of indexes too.
  app.use(async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow, noarchive, noai, noimageai');
  });
  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
  // Health check for the host (and the Dockerfile's HEALTHCHECK): 200 if the server answers and
  // its accounts database can be read, otherwise 503 so the host can restart it. No sign-in
  // needed, and it reveals nothing.
  app.get('/healthz', (c) => {
    try {
      db.prepare('SELECT 1').get();
      return c.text('ok');
    } catch {
      return c.text('database unavailable', 503);
    }
  });

  app.get('/static/:file', (c) => {
    const file = STATIC[c.req.param('file')];
    if (!file) return c.notFound();
    c.header('Content-Type', file.type);
    // Fingerprinted addresses never change content; anything else is checked each time.
    c.header('Cache-Control', c.req.query('v') === file.hash ? 'public, max-age=31536000, immutable' : 'no-cache');
    return c.body(file.body);
  });

  // Extension API: bearer tokens, CORS open to browser-extension origins only.
  app.use(
    '/api/*',
    cors({
      origin: (origin) => (EXTENSION_ORIGIN.test(origin) ? origin : null),
      allowHeaders: ['Authorization', 'Content-Type'],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      maxAge: 86400,
    }),
  );
  app.route('/api', apiRoutes);

  // Website: same-origin form posts only (the Host the browser used must match its Origin).
  const site = new Hono<Env>();
  const headers = secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      frameSrc: ["'self'"],
      frameAncestors: ["'self'"],
    },
    crossOriginEmbedderPolicy: false,
    // Not "no-referrer" (the default): with it, browsers send "Origin: null" on form posts, and
    // over plain HTTP to anything but localhost (a NAS at http://nas:8787) there's no
    // Sec-Fetch-Site either, so the form check below refused every form: setup, sign-in.
    // "same-origin" still sends nothing to other sites.
    referrerPolicy: 'same-origin',
  });
  // Saved pages and their archived files set their own, stricter sandbox policy instead.
  // So do a share's (see routes/share.tsx).
  const ownPolicy = /^\/(u\/\d+|s\/[\w-]+)\/items\/\d+\/(page|asset\/[0-9a-f]{64})$/;
  site.use((c, next) => (ownPolicy.test(c.req.path) ? next() : headers(c, next)));
  site.use(
    csrf({
      origin: (origin, c) => {
        try {
          return new URL(origin).host === c.req.header('host');
        } catch {
          return false;
        }
      },
    }),
  );
  site.route('/', authRoutes);
  site.route('/', assetRoutes); // see assetRoutes for why this is before the login check
  site.route('/', shareRoutes); // share links: no account needed
  site.use(requireSession);
  site.route('/', adminRoutes);
  site.route('/', shareAdminRoutes);
  site.route('/', webRoutes);

  app.route('/', site);

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    // The path only: query strings can hold search text.
    log.error(`${c.req.method} ${c.req.path} failed`, err);
    return c.text('Something went wrong. Check the server log.', 500);
  });

  return app;
}
