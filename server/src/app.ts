import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Hono } from 'hono';
import { log } from './log.ts';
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

const staticDir = new URL('../static/', import.meta.url);
const require = createRequire(import.meta.url);

// Small set of static files, loaded once at startup.
const STATIC: Record<string, { body: string; type: string }> = {
  'app.css': { body: fs.readFileSync(new URL('app.css', staticDir), 'utf8'), type: 'text/css; charset=utf-8' },
  'app.js': { body: fs.readFileSync(new URL('app.js', staticDir), 'utf8'), type: 'text/javascript; charset=utf-8' },
  'snaffle.css': { body: fs.readFileSync(new URL('snaffle.css', staticDir), 'utf8'), type: 'text/css; charset=utf-8' },
  'icon.svg': { body: fs.readFileSync(new URL('icon.svg', staticDir), 'utf8'), type: 'image/svg+xml' },
  'htmx.min.js': {
    body: fs.readFileSync(require.resolve('htmx.org/dist/htmx.min.js'), 'utf8'),
    type: 'text/javascript; charset=utf-8',
  },
};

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
    c.header('Cache-Control', 'public, max-age=3600');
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
  });
  // Saved pages and their archived files set their own, stricter sandbox policy instead.
  site.use((c, next) => (/^\/u\/\d+\/items\/\d+\/(page|asset\/[0-9a-f]{64})$/.test(c.req.path) ? next() : headers(c, next)));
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
  site.use(requireSession);
  site.route('/', adminRoutes);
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
