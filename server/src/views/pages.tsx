import type { Item, ItemSummary } from '../store/items.ts';
import type { Theme, ThemeWithCount } from '../store/themes.ts';
import type { ApiToken } from '../auth/users.ts';
import type { Passkey } from '../auth/passkeys.ts';
import { Flash, Layout } from './layout.tsx';
import { ItemRows, ThemeSelect } from './components.tsx';
import { formatBytes, formatDate, formatDateTime, hostname } from './util.ts';

type User = { id: number; username: string; role: string };

// --- login -----------------------------------------------------------------------------------

export function LoginPage({ error, next, message }: { error?: string; next?: string; message?: string }) {
  return (
    <Layout title="Sign in">
      <section class="login card">
        <h1>Snaffle</h1>
        <Flash error={error} message={message} />
        <form method="post" action="/login" class="stack">
          <input type="hidden" name="next" value={next ?? '/'} />
          <label>
            Username
            <input name="username" autocomplete="username webauthn" required autofocus />
          </label>
          <label>
            Password
            <input name="password" type="password" autocomplete="current-password" required />
          </label>
          <button type="submit" class="primary">Sign in</button>
        </form>
        <div class="divider"><span>or</span></div>
        <button type="button" id="passkey-login" data-next={next ?? '/'} class="wide">
          Sign in with a passkey
        </button>
        <p class="passkey-error flash error" hidden></p>
      </section>
    </Layout>
  );
}

// --- first-run setup ---------------------------------------------------------------------------

export function SetupCodePage({ error }: { error?: string }) {
  return (
    <Layout title="Set up">
      <section class="login card">
        <h1>Welcome to Snaffle</h1>
        <p class="hint">
          Enter the setup code printed in the server's log (for Docker: <code>docker logs</code>, or your host's log
          view). It proves you run this server.
        </p>
        <Flash error={error} />
        <form method="post" action="/setup/code" class="stack">
          <label>
            Setup code
            <input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="0000-0000-0000" required autofocus />
          </label>
          <button type="submit" class="primary">Continue</button>
        </form>
      </section>
    </Layout>
  );
}

export function SetupPage(props: { encryptionKey: string; keyGenerated: boolean; error?: string; username?: string }) {
  const { encryptionKey, keyGenerated, error, username } = props;
  return (
    <Layout title="Set up">
      <section class="setup card">
        <h1>Set up Snaffle</h1>
        <Flash error={error} />

        <h2>1. Save your encryption key</h2>
        <p class="hint">
          This key encrypts all your clips, notes and backups. Store it in your password manager now. You need it to
          restore a backup or move to another server, and if it's lost the data can't be recovered by anyone.
        </p>
        <div class="key-box">
          <code id="encryption-key">{encryptionKey}</code>
          <button type="button" class="small" data-copy="#encryption-key">Copy</button>
        </div>
        {keyGenerated ? (
          <p class="flash notice">
            This server created this key just now and holds it only in memory. Add it to your host's settings as a secret
            environment variable named <code>ENCRYPTION_KEY</code> (replacing <code>REPLACE_ME</code> if it's there). Until you do, every page shows a reminder; if the
            server restarts first, it stays locked until you add the key. Nothing is lost either way.
          </p>
        ) : (
          <p class="hint">This is the <code>ENCRYPTION_KEY</code> already set in this server's settings.</p>
        )}

        <h2>2. Create your account</h2>
        <form method="post" action="/setup" class="stack">
          <label>
            Username
            <input name="username" value={username ?? ''} autocomplete="username" required />
          </label>
          <label>
            Password (10+ characters)
            <input name="password" type="password" autocomplete="new-password" minlength={10} required />
          </label>
          <label>
            Repeat password
            <input name="password2" type="password" autocomplete="new-password" minlength={10} required />
          </label>
          <label class="check">
            <input type="checkbox" name="saved_key" value="yes" required />
            I've saved the encryption key somewhere safe
          </label>
          <button type="submit" class="primary">Create account</button>
        </form>

        <div class="divider"><span>or, moving from another server</span></div>
        {keyGenerated ? (
          <p class="hint">
            To restore a backup, this server must use your old server's key: set <code>ENCRYPTION_KEY</code> to that key in
            your host's settings, restart the server, and come back to this page.
          </p>
        ) : (
        <form id="restore-form" class="stack">
          <p class="hint">
            Restore a backup from your old server (Admin → Download backup); every account and everyone's clips come with it. This server
            must use the <strong>same</strong> encryption key as the old one, so the key above should match the one in
            your password manager.
          </p>
          <input type="file" id="restore-file" accept=".tar.gz,.tgz,application/gzip" aria-label="Backup file" required />
          <button type="submit">Restore backup</button>
          <p class="restore-status flash" hidden></p>
        </form>
        )}
      </section>
    </Layout>
  );
}

// --- home: search + list ---------------------------------------------------------------------

export type HomeProps = {
  user: User;
  themes: ThemeWithCount[];
  total: number;
  unthemed: number;
  query: string;
  themeParam: string; // '' | 'none' | id
  kind: string; // '' | 'clip' | 'note'
  heading: string;
  /** Themes whose name or description matches the search; shown above the results. */
  matchedThemes: ThemeWithCount[];
  items: ItemSummary[];
  hasMore: boolean;
  nextUrl: string;
};

export function Results(props: Pick<HomeProps, 'themes' | 'matchedThemes' | 'items' | 'hasMore' | 'nextUrl' | 'query'>) {
  const matched = props.matchedThemes;
  return (
    <div id="results">
      {matched.length > 0 && (
        <nav class="theme-matches" aria-label="Matching themes">
          <span class="label">Themes</span>
          {matched.map((t) => (
            <a href={`/?theme=${t.id}`} class="theme-chip" title={t.description || undefined}>
              {t.name} <span class="count">{t.item_count}</span>
            </a>
          ))}
        </nav>
      )}
      {props.items.length === 0 ? (
        <p class="empty">
          {props.query
            ? matched.length
              ? 'No clips or notes match that search.'
              : 'Nothing matches that search.'
            : 'Nothing here yet. Clip a page with the extension, or write a note.'}
        </p>
      ) : (
        <ul class="items">
          <ItemRows items={props.items} themes={props.themes} hasMore={props.hasMore} nextUrl={props.nextUrl} />
        </ul>
      )}
    </div>
  );
}

export function HomePage(props: HomeProps) {
  const link = (theme: string) => {
    const p = new URLSearchParams();
    if (theme) p.set('theme', theme);
    if (props.query) p.set('q', props.query);
    const s = p.toString();
    return s ? `/?${s}` : '/';
  };
  return (
    <Layout title={props.heading} user={props.user}>
      <div class="home">
        <aside class="sidebar">
          <nav class="themes-nav">
            <a href={link('')} class={props.themeParam === '' ? 'active' : ''}>
              Everything <span class="count">{props.total}</span>
            </a>
            <a href={link('none')} class={props.themeParam === 'none' ? 'active' : ''}>
              No theme <span class="count">{props.unthemed}</span>
            </a>
            <h2>Themes</h2>
            {props.themes.map((t) => (
              <a href={link(String(t.id))} class={props.themeParam === String(t.id) ? 'active' : ''}>
                {t.name} <span class="count">{t.item_count}</span>
              </a>
            ))}
            <form method="post" action="/themes" class="new-theme">
              <input name="name" placeholder="New theme…" aria-label="New theme name" required />
            </form>
          </nav>
        </aside>
        <section class="content">
          <form
            class="search"
            action="/"
            method="get"
            hx-get="/"
            hx-target="#results"
            hx-select="#results"
            hx-swap="outerHTML"
            hx-push-url="true"
            hx-trigger="input delay:250ms, submit"
          >
            <input
              type="search"
              name="q"
              value={props.query}
              placeholder="Search clips and notes"
              aria-label="Search"
              autofocus
            />
            <select name="kind" aria-label="Type">
              <option value="" selected={props.kind === ''}>Clips and notes</option>
              <option value="clip" selected={props.kind === 'clip'}>Clips</option>
              <option value="note" selected={props.kind === 'note'}>Notes</option>
            </select>
            {props.themeParam && <input type="hidden" name="theme" value={props.themeParam} />}
          </form>
          <h1 class="heading">{props.heading}</h1>
          <Results {...props} />
        </section>
      </div>
    </Layout>
  );
}

// --- item detail -----------------------------------------------------------------------------

export function ItemPage(props: { user: User; item: Item; themes: Theme[]; archived: { count: number; bytes: number }; message?: string }) {
  const { user, item, themes, archived, message } = props;
  const isClip = item.kind === 'clip';
  const pageUrl = `/u/${user.id}/items/${item.id}/page`;
  let missing: { url: string; reason: string }[] = [];
  try {
    missing = item.missing ? JSON.parse(item.missing) : [];
  } catch {
    /* ignore */
  }
  return (
    <Layout title={item.title} user={user}>
      <article class="item-page">
        <p class="back"><a href={item.theme_id ? `/?theme=${item.theme_id}` : '/'}>← Back</a></p>
        <Flash message={message} />
        <form method="post" action={`/items/${item.id}`} class="stack card">
          <input name="title" value={item.title} class="title-input" aria-label="Title" required />
          {isClip && item.url && (
            <p class="item-meta">
              <a href={item.url} target="_blank" rel="noopener noreferrer">{hostname(item.url)} ↗</a>
              {item.byline && <span>{item.byline}</span>}
              <span>Clipped {formatDateTime(item.created_at)}</span>
              {item.page_bytes && (
                <span title="Page plus archived images, fonts and other files">
                  {formatBytes(item.page_bytes + archived.bytes)}
                  {archived.count > 0 && ` · ${archived.count} files archived`}
                </span>
              )}
            </p>
          )}
          {!isClip && <p class="item-meta"><span>Created {formatDateTime(item.created_at)}</span></p>}
          <label>
            {isClip ? 'Note' : 'Text'}
            <textarea name="note" rows={isClip ? 4 : 14} placeholder={isClip ? 'Why you clipped this…' : ''}>
              {item.note}
            </textarea>
          </label>
          <div class="row">
            <label class="inline-label">
              Theme <ThemeSelect themes={themes} selected={item.theme_id} />
            </label>
            <span class="spacer"></span>
            <button type="submit" class="primary">Save</button>
          </div>
        </form>
        <form method="post" action={`/items/${item.id}/delete`} class="delete-form"
          data-confirm={`Delete "${item.title}"? This can't be undone.`}>
          <button type="submit" class="danger small">Delete {isClip ? 'clip' : 'note'}</button>
        </form>
        {isClip && item.page_file && (
          <section class="snapshot">
            <div class="row">
              <h2>Saved page</h2>
              <span class="spacer"></span>
              <a href={pageUrl} target="_blank">Open full size ↗</a>
            </div>
            {missing.length > 0 && (
              <details class="missing">
                <summary>
                  Incomplete: {missing.length} {missing.length === 1 ? 'part' : 'parts'} of this page couldn't be archived
                </summary>
                <p class="hint">These are left out of the saved copy, which never loads anything from the original site.</p>
                <ul>
                  {missing.map((m) => (
                    <li>
                      <span class="missing-url">{m.url}</span> <span class="muted">({m.reason})</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <iframe
              src={pageUrl}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerpolicy="no-referrer"
              title="Saved copy of the page"
            ></iframe>
          </section>
        )}
        {isClip && !item.page_file && item.text && (
          <section class="snapshot">
            <h2>Saved text</h2>
            <div class="saved-text">{item.text}</div>
          </section>
        )}
      </article>
    </Layout>
  );
}

// --- new note --------------------------------------------------------------------------------

export function NewNotePage({ user, themes, themeId, error }: { user: User; themes: Theme[]; themeId: number | null; error?: string }) {
  return (
    <Layout title="New note" user={user}>
      <section class="item-page">
        <h1>New note</h1>
        <Flash error={error} />
        <form method="post" action="/notes" class="stack card">
          <input name="title" placeholder="Title" class="title-input" aria-label="Title" required autofocus />
          <textarea name="note" rows={14} placeholder="Write anything…" aria-label="Note text"></textarea>
          <div class="row">
            <label class="inline-label">
              Theme <ThemeSelect themes={themes} selected={themeId} />
            </label>
            <span class="spacer"></span>
            <button type="submit" class="primary">Save note</button>
          </div>
        </form>
      </section>
    </Layout>
  );
}

// --- themes ----------------------------------------------------------------------------------

export function ThemesPage({ user, themes, error, message }: { user: User; themes: ThemeWithCount[]; error?: string; message?: string }) {
  return (
    <Layout title="Themes" user={user}>
      <section class="narrow">
        <h1>Themes</h1>
        <p class="hint">A theme groups clips and notes on one subject, like a notebook. Deleting a theme keeps its items; they move to "No theme".</p>
        <Flash error={error} message={message} />
        <form method="post" action="/themes" class="row card">
          <input name="name" placeholder="New theme name" aria-label="New theme name" required />
          <button type="submit" class="primary">Add theme</button>
        </form>
        <ul class="theme-list">
          {themes.map((t) => (
            <li class="card">
              <form method="post" action={`/themes/${t.id}`} class="stack">
                <div class="row">
                  <input name="name" value={t.name} aria-label="Theme name" required />
                  <a href={`/?theme=${t.id}`} class="count-link">{t.item_count} items</a>
                </div>
                <input name="description" value={t.description} placeholder="Description (optional)" aria-label="Description" />
                <div class="row">
                  <button type="submit">Save</button>
                  <span class="spacer"></span>
                  <button
                    type="submit"
                    formaction={`/themes/${t.id}/delete`}
                    class="danger small"
                    data-confirm={`Delete the theme "${t.name}"? Its ${t.item_count} items will be kept, with no theme.`}
                  >
                    Delete theme
                  </button>
                </div>
              </form>
            </li>
          ))}
        </ul>
      </section>
    </Layout>
  );
}

// --- settings --------------------------------------------------------------------------------

export function SettingsPage(props: {
  user: User;
  pendingKey?: string | null;
  passkeys: Passkey[];
  tokens: ApiToken[];
  passkeysAvailable: boolean;
  error?: string;
  message?: string;
}) {
  return (
    <Layout title="Settings" user={props.user}>
      <section class="narrow">
        <h1>Settings</h1>
        <Flash error={props.error} message={props.message} />

        {props.pendingKey && (
          <section id="encryption-key-section">
            <h2>Encryption key: not saved in server settings yet</h2>
            <p class="flash notice">
              Add this key to your host's settings as a secret environment variable named <code>ENCRYPTION_KEY</code> (replacing <code>REPLACE_ME</code> if it's there), and
              keep a copy in your password manager. Until you do, a restart locks the server (nothing is lost; it unlocks
              once the key is set). This section disappears once the server is running with the key in its settings.
            </p>
            <div class="key-box">
              <code id="encryption-key">{props.pendingKey}</code>
              <button type="button" class="small" data-copy="#encryption-key">Copy</button>
            </div>
          </section>
        )}

        <h2>Passkeys</h2>
        {!props.passkeysAvailable && (
          <p class="hint">Passkeys need the site to be served over HTTPS (or on localhost). Set PUBLIC_URL to the HTTPS address.</p>
        )}
        <ul class="plain-list">
          {props.passkeys.map((p) => (
            <li class="row">
              <span>
                <strong>{p.name}</strong>
                <span class="muted"> · added {formatDate(p.created_at)}{p.last_used_at ? ` · last used ${formatDate(p.last_used_at)}` : ''}</span>
              </span>
              <span class="spacer"></span>
              <form method="post" action={`/settings/passkeys/${encodeURIComponent(p.id)}/delete`} data-confirm={`Remove the passkey "${p.name}"?`}>
                <button type="submit" class="danger small">Remove</button>
              </form>
            </li>
          ))}
          {props.passkeys.length === 0 && <li class="muted">No passkeys yet.</li>}
        </ul>
        {props.passkeysAvailable && (
          <div class="row card">
            <input id="passkey-name" placeholder="Name, e.g. MacBook, iPhone" aria-label="Passkey name" />
            <button type="button" id="passkey-register" class="primary">Add a passkey</button>
          </div>
        )}
        <p class="passkey-error flash error" hidden></p>

        <h2>Browser extensions</h2>
        <p class="hint">Each signed-in extension has its own token. Remove one to sign that browser out.</p>
        <ul class="plain-list">
          {props.tokens.map((t) => (
            <li class="row">
              <span>
                <strong>{t.name}</strong>
                <span class="muted"> · added {formatDate(t.created_at)}{t.last_used_at ? ` · last used ${formatDate(t.last_used_at)}` : ''}</span>
              </span>
              <span class="spacer"></span>
              <form method="post" action={`/settings/tokens/${t.id}/delete`} data-confirm={`Sign out "${t.name}"?`}>
                <button type="submit" class="danger small">Remove</button>
              </form>
            </li>
          ))}
          {props.tokens.length === 0 && <li class="muted">No extensions signed in.</li>}
        </ul>

        {props.user.role === 'admin' && (
          <>
            <h2>Server</h2>
            <p class="hint">Backups, invites and space used are on the <a href="/admin">Admin</a> page.</p>
          </>
        )}

        <h2>Change password</h2>
        <form method="post" action="/settings/password" class="stack card">
          <input type="text" name="username" value={props.user.username} autocomplete="username" hidden />
          <label>
            Current password
            <input type="password" name="current" autocomplete="current-password" required />
          </label>
          <label>
            New password (10+ characters)
            <input type="password" name="password" autocomplete="new-password" minlength={10} required />
          </label>
          <div class="row">
            <span class="spacer"></span>
            <button type="submit" class="primary">Change password</button>
          </div>
        </form>
      </section>
    </Layout>
  );
}

// --- admin -----------------------------------------------------------------------------------

export type AdminUserRow = {
  id: number;
  username: string;
  role: string;
  disabled: number;
  created_at: number;
  last_seen_at: number | null;
  usage: { database: number; pages: number; files: number; total: number };
};

export type AdminInviteRow = {
  id: number;
  note: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  used_by_name: string | null;
};

const size = (n: number) => formatBytes(n) || '0 KB';

/** A link shown once, right after it's made (invite or password reset). */
export type NewLink = { kind: 'invite' | 'reset'; url: string; label: string };

export function AdminPage(props: {
  user: User;
  users: AdminUserRow[];
  invites: AdminInviteRow[];
  accountsBytes: number;
  disk: { size: number; free: number } | null;
  newLink?: NewLink;
  error?: string;
  message?: string;
}) {
  const now = Math.floor(Date.now() / 1000);
  const usersTotal = props.users.reduce((sum, u) => sum + u.usage.total, 0);
  const snaffleTotal = usersTotal + props.accountsBytes;
  const largest = Math.max(1, ...props.users.map((u) => u.usage.total));
  return (
    <Layout title="Admin" user={props.user}>
      <section class="admin">
        <h1>Admin</h1>
        <Flash error={props.error} message={props.message} />

        {props.newLink && (
          <section class="card new-link">
            <p>
              <strong>{props.newLink.label}</strong>
              <br />
              <span class="hint">
                {props.newLink.kind === 'invite'
                  ? 'Send this link to them. It works once and expires in 7 days. It is only shown now.'
                  : 'Send this link to them. It lets them choose a new password, works once, and expires in 24 hours. It is only shown now.'}
              </span>
            </p>
            <div class="key-box">
              <code id="new-link">{props.newLink.url}</code>
              <button type="button" class="small" data-copy="#new-link">Copy</button>
            </div>
          </section>
        )}

        <h2>Space used</h2>
        <div class="stats">
          <div class="stat card">
            <span class="stat-label">Snaffle data</span>
            <span class="stat-value">{size(snaffleTotal)}</span>
            <span class="hint">all users, plus accounts ({size(props.accountsBytes)})</span>
          </div>
          {props.disk && (
            <div class="stat card">
              <span class="stat-label">Disk free</span>
              <span class="stat-value">{size(props.disk.free)}</span>
              <span class="hint">of {size(props.disk.size)}</span>
              <span class="meter" aria-hidden="true">
                <span style={`width:${Math.min(100, Math.round(((props.disk.size - props.disk.free) / Math.max(1, props.disk.size)) * 100))}%`}></span>
              </span>
            </div>
          )}
          <div class="stat card">
            <span class="stat-label">Users</span>
            <span class="stat-value">{props.users.length}</span>
            <span class="hint">{props.users.filter((u) => u.disabled).length} disabled</span>
          </div>
        </div>

        <h2>Users</h2>
        <p class="hint">Sizes on disk only: the database (clips, notes, page text), saved pages, and archived images and fonts. You can't see anyone's clips from here.</p>
        <div class="table-wrap">
          <table class="users-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Last active</th>
                <th class="num">Database</th>
                <th class="num">Pages</th>
                <th class="num">Images &amp; fonts</th>
                <th class="num">Total</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {props.users.map((u) => {
                const self = u.id === props.user.id;
                return (
                  <tr class={u.disabled ? 'disabled' : ''}>
                    <td>
                      <strong>{u.username}</strong>
                      {u.role === 'admin' && <span class="badge">admin</span>}
                      {u.disabled ? <span class="badge muted-badge">disabled</span> : ''}
                      <br />
                      <span class="hint">joined {formatDate(u.created_at)}</span>
                    </td>
                    <td>{u.last_seen_at ? formatDate(u.last_seen_at) : <span class="muted">never</span>}</td>
                    <td class="num">{size(u.usage.database)}</td>
                    <td class="num">{size(u.usage.pages)}</td>
                    <td class="num">{size(u.usage.files)}</td>
                    <td class="num">
                      <strong>{size(u.usage.total)}</strong>
                      <span class="meter" aria-hidden="true">
                        <span style={`width:${Math.round((u.usage.total / largest) * 100)}%`}></span>
                      </span>
                    </td>
                    <td class="actions">
                      {!self && (
                        <details class="menu">
                          <summary class="button small">Manage</summary>
                          <div class="menu-body card stack">
                            <form method="post" action={`/admin/users/${u.id}/reset`}>
                              <button type="submit" class="small wide">Password reset link</button>
                            </form>
                            <form method="post" action={`/admin/users/${u.id}/${u.disabled ? 'enable' : 'disable'}`}>
                              <button type="submit" class="small wide">{u.disabled ? 'Enable account' : 'Disable account'}</button>
                            </form>
                            <form method="post" action={`/admin/users/${u.id}/delete`} class="stack">
                              <label class="small">
                                Type <strong>{u.username}</strong> to delete the account and all its data
                                <input name="confirm" autocomplete="off" required />
                              </label>
                              <button type="submit" class="danger small">Delete permanently</button>
                            </form>
                          </div>
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <h2>Invites</h2>
        <p class="hint">Snaffle has no open sign-up: people join with an invite link from you. Each link works once and expires after 7 days.</p>
        <form method="post" action="/admin/invites" class="row card">
          <input name="note" placeholder="Who it's for (just a reminder for you)" aria-label="Who the invite is for" maxlength={120} />
          <button type="submit" class="primary">Create invite link</button>
        </form>
        <ul class="plain-list">
          {props.invites.map((i) => (
            <li class="row">
              <span>
                <strong>{i.note || 'Invite'}</strong>
                <span class="muted">
                  {' · '}
                  {i.used_at
                    ? `used by ${i.used_by_name ?? 'a deleted user'} on ${formatDate(i.used_at)}`
                    : i.expires_at <= now
                      ? `expired ${formatDate(i.expires_at)}`
                      : `created ${formatDate(i.created_at)}, expires ${formatDate(i.expires_at)}`}
                </span>
              </span>
              <span class="spacer"></span>
              {!i.used_at && i.expires_at > now && (
                <form method="post" action={`/admin/invites/${i.id}/delete`} data-confirm="Cancel this invite? The link will stop working.">
                  <button type="submit" class="danger small">Cancel</button>
                </form>
              )}
            </li>
          ))}
          {props.invites.length === 0 && <li class="muted">No invites yet.</li>}
        </ul>

        <h2>Backup</h2>
        <p class="hint">
          Downloads the whole server (every account and everyone's clips) as one file, encrypted with the server's
          encryption key. Restore it onto a new server from its setup page, with the same key.
        </p>
        <p>
          <a class="button" href="/admin/backup">Download backup</a>
        </p>
      </section>
    </Layout>
  );
}

// --- joining with an invite, and password reset ----------------------------------------------

export function InvitePage(props: { token: string; valid: boolean; error?: string; username?: string }) {
  return (
    <Layout title="Join Snaffle">
      <section class="login card">
        <h1>Join Snaffle</h1>
        <Flash error={props.error} />
        {props.valid ? (
          <form method="post" action={`/invite/${props.token}`} class="stack">
            <p class="hint">You've been invited. Choose a username and password; your clips are private to you.</p>
            <label>
              Username
              <input name="username" value={props.username ?? ''} autocomplete="username" required autofocus />
            </label>
            <label>
              Password (10+ characters)
              <input name="password" type="password" autocomplete="new-password" minlength={10} required />
            </label>
            <label>
              Password again
              <input name="password2" type="password" autocomplete="new-password" minlength={10} required />
            </label>
            <button type="submit" class="primary">Create account</button>
          </form>
        ) : (
          <p>This invite link has expired or has already been used. Ask whoever sent it for a new one.</p>
        )}
      </section>
    </Layout>
  );
}

export function ResetPage(props: { token: string; username: string | null; error?: string }) {
  return (
    <Layout title="Choose a new password">
      <section class="login card">
        <h1>New password</h1>
        <Flash error={props.error} />
        {props.username ? (
          <form method="post" action={`/reset/${props.token}`} class="stack">
            <p class="hint">
              Choose a new password for <strong>{props.username}</strong>. You'll be signed out of other browsers; signed-in
              extensions keep working.
            </p>
            <input type="text" name="username" value={props.username} autocomplete="username" hidden />
            <label>
              New password (10+ characters)
              <input name="password" type="password" autocomplete="new-password" minlength={10} required autofocus />
            </label>
            <label>
              Password again
              <input name="password2" type="password" autocomplete="new-password" minlength={10} required />
            </label>
            <button type="submit" class="primary">Set password</button>
          </form>
        ) : (
          <p>This reset link has expired or has already been used. Ask the admin for a new one.</p>
        )}
      </section>
    </Layout>
  );
}
