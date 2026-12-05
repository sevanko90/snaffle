import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';

type Props = { title: string; user?: { username: string } | null; children?: Child };

export function Layout({ title, user, children }: Props) {
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title === 'Snaffle' ? title : `${title} · Snaffle`}</title>
          <link rel="stylesheet" href="/static/app.css" />
          <script src="/static/htmx.min.js" defer></script>
          <script src="/static/app.js" defer></script>
        </head>
        <body>
          {user && (
            <header class="topbar">
              <a class="brand" href="/">Snaffle</a>
              <nav>
                <a href="/notes/new" class="button small">New note</a>
                <a href="/themes">Themes</a>
                <a href="/settings">Settings</a>
                <form method="post" action="/logout" class="inline">
                  <button type="submit" class="link">Sign out</button>
                </form>
              </nav>
            </header>
          )}
          <main>{children}</main>
        </body>
      </html>
    </>
  );
}

export function Flash({ error, message }: { error?: string | null; message?: string | null }) {
  return (
    <>
      {error && <p class="flash error" role="alert">{error}</p>}
      {message && <p class="flash ok" role="status">{message}</p>}
    </>
  );
}
