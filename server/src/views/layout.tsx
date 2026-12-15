import { staticUrl } from '../static.ts';
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { keySource } from '../crypto.ts';
import { config } from '../config.ts';
import { Icon, IconSprite, Logo } from './components.tsx';

export type Section = 'library' | 'shares' | 'storage' | 'settings' | 'admin';
/** The pages in the top bar's Tools menu. */
const TOOLS: readonly Section[] = ['storage', 'settings', 'admin'];
type Props = {
  title: string;
  user?: { username: string; role?: string } | null;
  nav?: Section;
  /** Page controls shown in the top bar, between the logo and the links (the library's). */
  toolbar?: Child;
  children?: Child;
};

export function Layout({ title, user, nav, toolbar, children }: Props) {
  const link = (section: Section, href: string, label: string) => (
    <a href={href} class={nav === section ? 'current' : undefined} aria-current={nav === section ? 'page' : undefined}>
      {label}
    </a>
  );
  const toolLink = (section: Section, href: string, icon: string, label: string) => (
    <a role="menuitem" class="menu-item" href={href} aria-current={nav === section ? 'page' : undefined}>
      <Icon name={icon} size={15} />
      {label}
    </a>
  );
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title === 'Snaffle' ? title : `${title} · Snaffle`}</title>
          <link rel="icon" href={staticUrl('icon.svg')} type="image/svg+xml" />
          <link rel="stylesheet" href={staticUrl('snaffle.css')} />
          <link rel="stylesheet" href={staticUrl('app.css')} />
          {/* Before the page draws, so the library doesn't jump: folders as icons, the list's width
              beside the reading pane (see app.js). */}
          <script src={staticUrl('early.js')}></script>
          <script src={staticUrl('htmx.min.js')} defer></script>
          <script src={staticUrl('app.js')} defer></script>
          {/* Without JavaScript the note's Edit button can't work, so show the textarea. */}
          {raw('<noscript><style>.note-field textarea { display: block !important; } .note-edit { display: none !important; }</style></noscript>')}
        </head>
        <body>
          {user && <IconSprite />}
          {user && (
            <header class="topbar">
              <div class="topbar-inner">
                <a class="brand" href="/">
                  <Logo />
                  <span class="brand-name">Snaffle</span>
                </a>
                {toolbar}
                <nav>
                  {/* In the library, the logo leads there. */}
                  {nav !== 'library' && link('library', '/', 'Library')}
                  {config.sharing && link('shares', '/shares', 'Shared')}
                  {/* Tools: Storage, Settings and (for the admin) Admin, in a menu to save room. */}
                  <details class="popover tools-menu">
                    <summary class={nav && TOOLS.includes(nav) ? 'current' : undefined}>
                      Tools
                      <Icon name="chevron-down" size={14} />
                    </summary>
                    <div class="tools-menu-list card" role="menu">
                      {toolLink('storage', '/storage', 'hard-drive', 'Storage')}
                      {toolLink('settings', '/settings', 'settings', 'Settings')}
                      {user.role === 'admin' && (
                        <>
                          <hr />
                          {toolLink('admin', '/admin', 'shield', 'Admin')}
                        </>
                      )}
                    </div>
                  </details>
                  <form method="post" action="/logout" class="inline">
                    <button type="submit" class="link">Sign out</button>
                  </form>
                  {/* New note, and other ways to add (its menu): a split button. */}
                  <span class="split-button">
                    <a href="/notes/new" class="button primary">New note</a>
                    <details class="popover add-menu">
                      <summary class="button primary split-arrow" aria-label="More ways to add" title="More ways to add">
                        <Icon name="chevron-down" size={14} />
                      </summary>
                      <div class="add-menu-list card" role="menu">
                        <a role="menuitem" class="menu-item" href="/import">
                          <Icon name="download" size={15} />
                          Import Evernote file…
                        </a>
                      </div>
                    </details>
                  </span>
                </nav>
              </div>
            </header>
          )}
          {user && keySource === 'generated' && (
            <p class="key-banner" role="alert">
              Your encryption key isn't in the server's settings yet, so a restart will lock the server.{' '}
              <a href="/settings#encryption-key-section">Show the key and what to do</a>
            </p>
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
