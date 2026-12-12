import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import type { User } from '../auth/users.ts';
import type { NoteFile } from '../store/assets.ts';
import { isBookmark, type Item } from '../store/items.ts';
import type { Share, ShareListing, SharedSummary } from '../store/shares.ts';
import { staticUrl } from '../static.ts';
import { Icon, Logo, Tile } from './components.tsx';
import { Flash, Layout } from './layout.tsx';
import { notePdfs, noteText, renderNote } from './markdown.ts';
import { PdfPanel, pdfFileName } from './pages.tsx';
import { formatDate, formatDateTime, hostname, richText, timeAgo } from './util.ts';

// Sharing by link: the share page anyone with the link sees (/s/:token), and the owner's pages
// (/shares, and sharing a folder or item).

// --- the share page (no account) --------------------------------------------------------------

/** A page outside the library: no top bar, account links or icon sprite beyond what it uses. */
function SharedLayout({ title, children, bodyClass }: { title: string; children?: Child; bodyClass?: string }) {
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="referrer" content="no-referrer" />
          <title>{title}</title>
          <link rel="icon" href={staticUrl('icon.svg')} type="image/svg+xml" />
          <link rel="stylesheet" href={staticUrl('snaffle.css')} />
          <link rel="stylesheet" href={staticUrl('app.css')} />
          <script src={staticUrl('app.js')} defer></script>
        </head>
        <body class={bodyClass}>
          <main class="share-main">{children}</main>
        </body>
      </html>
    </>
  );
}

/** Expired, revoked or unknown: says nothing about what was shared. */
export function ShareEndedPage() {
  return (
    <SharedLayout title="Link ended · Snaffle">
      <section class="share-ended card">
        <Logo size={36} />
        <h1>This link has ended</h1>
        <p class="muted">Whoever shared it has stopped sharing, or it has expired. Ask them for a new link.</p>
      </section>
    </SharedLayout>
  );
}

export type SharePageProps = {
  token: string;
  share: Share;
  owner: string;
  /** The folder's name, for a folder's share. */
  folderName: string | null;
  items: SharedSummary[];
  /** The item in the reading pane (the first, if none was chosen). */
  open: Item | undefined;
  /** True when the address chose it: on a phone, the item is then the whole page. */
  chosen: boolean;
  files?: Map<string, NoteFile>;
  view?: string;
  pdf?: string;
};

export function SharePage(props: SharePageProps) {
  const { token, share, items, open } = props;
  const one = share.item_id != null;
  const title = share.title || props.folderName || open?.title || 'Shared';
  const base = `/s/${token}`;
  return (
    <SharedLayout title={`${title} · Snaffle`} bodyClass={one || props.chosen ? 'share-open' : undefined}>
      <header class="share-banner">
        <div class="share-banner-text">
          <p class="share-by">
            Shared by <strong>{props.owner}</strong> · {formatDate(share.created_at)}
          </p>
          <h1>{title}</h1>
          {share.message && <p class="share-message">{richText(share.message)}</p>}
        </div>
        <p class="share-archived">
          <Icon name="note" size={14} />
          Archived copies, not the live pages
        </p>
      </header>
      <div class={one ? 'share-body one' : 'share-body'}>
        {!one && (
          <section class="share-list item-list" aria-label="Shared clips and notes">
            <div class="items-head">
              <span>
                {items.length} {items.length === 1 ? 'item' : 'items'}
              </span>
              <span class="col-date">Saved</span>
            </div>
            <ul class="items">
              {items.map((item) => (
                <ShareRow item={item} base={base} current={item.id === open?.id} />
              ))}
              {items.length === 0 && <li class="item muted">Nothing here yet.</li>}
            </ul>
          </section>
        )}
        <section class="share-pane" aria-label="Reading pane">
          {open ? <SharedItem {...props} item={open} base={base} back={!one} /> : <p class="pane-empty">Nothing here yet.</p>}
        </section>
      </div>
    </SharedLayout>
  );
}

function ShareRow({ item, base, current }: { item: SharedSummary; base: string; current: boolean }) {
  const host = hostname(item.url);
  const isNote = item.kind === 'note';
  const title = item.title || 'Untitled';
  const preview = isNote ? noteText(item.note) : item.excerpt;
  return (
    <li class={current ? 'item current' : 'item'} aria-current={current ? 'true' : undefined}>
      <div class="item-main">
        <div class="item-head">
          {isNote ? (
            <span class="site-icon note-icon" aria-hidden="true">
              <Icon name="note" size={12} />
            </span>
          ) : item.icon_asset ? (
            <img class="site-icon" src={`${base}/items/${item.id}/icon`} alt="" width={16} height={16} loading="lazy" />
          ) : (
            <span class="site-icon letter" aria-hidden="true">{(host || '?').charAt(0).toUpperCase()}</span>
          )}
          <a class="item-title" href={`${base}?item=${item.id}`} title={title}>
            {title}
          </a>
        </div>
        <div class="item-site">{isNote ? 'Note' : host}</div>
        {preview && (
          <p class={isNote ? 'item-preview' : 'item-preview item-excerpt'}>
            <span class="text">{richText(preview.slice(0, 300), { truncated: preview.length > 300 })}</span>
          </p>
        )}
        {item.hero_asset && <img class="item-hero" src={`${base}/items/${item.id}/hero`} alt="" width={64} height={64} loading="lazy" />}
      </div>
      <time class="item-date" datetime={new Date(item.created_at * 1000).toISOString()}>
        {formatDate(item.created_at)}
      </time>
    </li>
  );
}

/** A shared clip or note, read-only: the clip view in a viewer mode. */
function SharedItem(props: SharePageProps & { item: Item; base: string; back: boolean }) {
  const { item, base } = props;
  const isClip = item.kind === 'clip';
  const host = hostname(item.url);
  const itemBase = `${base}/items/${item.id}/`;
  const pageUrl = `${itemBase}page`;
  const here = `${base}?item=${item.id}`;
  const hasPage = isClip && !!item.page_file;
  const hasText = isClip && !!item.text;
  const view = item.pdf_asset ? null : hasPage && (props.view !== 'text' || !hasText) ? 'page' : hasText ? 'text' : null;
  return (
    <article class="item-page shared-item">
      {props.back && (
        <a class="back share-back" href={base}>
          <Icon name="chevron-left" />
          All items
        </a>
      )}
      <div class="clip-head">
        {!isClip ? (
          <span class="site-icon note-icon" aria-hidden="true"><Icon name="note" /></span>
        ) : item.icon_asset ? (
          <img class="site-icon" src={`${itemBase}icon`} alt="" width={16} height={16} />
        ) : (
          <span class="site-icon letter" aria-hidden="true">{(host || '?').charAt(0).toUpperCase()}</span>
        )}
        <div class="clip-head-text">
          <h2 class="shared-title">{item.title || 'Untitled'}</h2>
          <p class="clip-meta">
            {isClip && item.url && (
              <a href={item.url} target="_blank" rel="noopener noreferrer">
                {host}
                <Icon name="external" size={12} />
              </a>
            )}
            {item.byline && <span>By {item.byline}</span>}
            <span title={formatDateTime(item.created_at)}>
              {isClip ? 'Saved' : 'Written'} {formatDate(item.created_at)}
            </span>
          </p>
        </div>
      </div>
      {!isClip && (
        <section class="card clip-card">
          <div class="note-view md long">{renderNote(item.note, { assetBase: itemBase, files: props.files })}</div>
        </section>
      )}
      {!isClip && props.files && (
        <PdfPanel
          item={item}
          assetBase={itemBase}
          files={props.files}
          pdfs={notePdfs(item.note, props.files)}
          chosen={props.pdf}
          tabHref={(id) => `${here}&pdf=${id}`}
        />
      )}
      {isClip && item.pdf_asset && props.files?.has(item.pdf_asset) && (
        <PdfPanel item={item} assetBase={itemBase} files={props.files} pdfs={[{ id: item.pdf_asset, name: pdfFileName(item) }]} heading="Saved PDF" />
      )}
      {isBookmark(item) && <p class="muted">A bookmark: only the address was saved, not the page.</p>}
      {view && (
        <section class="card clip-card snapshot">
          <div class="clip-band">
            {hasPage && hasText ? (
              <nav class="view-switch" aria-label="Show">
                <a href={here} aria-current={view === 'page' ? 'page' : undefined}>
                  <Icon name="monitor" size={14} />
                  Page as saved
                </a>
                <a href={`${here}&view=text`} aria-current={view === 'text' ? 'page' : undefined}>
                  <Icon name="note" size={14} />
                  Readable text
                </a>
              </nav>
            ) : (
              <h2>{view === 'page' ? 'Page as saved' : 'Saved text'}</h2>
            )}
            <span class="spacer"></span>
            {view === 'page' && (
              <a class="open-full" href={pageUrl} target="_blank">
                <Icon name="maximize" size={14} />
                Open full size
              </a>
            )}
          </div>
          {view === 'page' ? (
            <div class="frame-viewport" data-snapshot-frame>
              {/* Never scripts; same-origin only so the page's own policy applies as on the owner's. */}
              <iframe
                src={pageUrl}
                sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
                referrerpolicy="no-referrer"
                title="Saved copy of the page"
              ></iframe>
            </div>
          ) : (
            <div class="saved-text">{item.text}</div>
          )}
        </section>
      )}
    </article>
  );
}

// --- the owner's pages ----------------------------------------------------------------------

export const shareUrl = (origin: string, token: string) => `${origin}/s/${token}`;

function shareStatus(s: Share, now = Date.now() / 1000): string {
  if (s.revoked_at) return `Stopped ${formatDate(s.revoked_at)}`;
  if (s.expires_at && s.expires_at <= now) return `Expired ${formatDate(s.expires_at)}`;
  const opened = s.last_opened_at ? `opened ${timeAgo(s.last_opened_at)}` : 'not opened yet';
  return s.expires_at ? `${opened} · ends ${formatDate(s.expires_at)}` : opened;
}

/** /shares: every link the owner has made, with when it was last opened; copy or stop each. */
export function SharesPage(props: { user: User; shares: ShareListing[]; origin: string; message?: string }) {
  const now = Date.now() / 1000;
  const live = props.shares.filter((s) => !s.revoked_at && (!s.expires_at || s.expires_at > now));
  const ended = props.shares.filter((s) => !live.includes(s));
  const row = (s: ShareListing) => {
    const isLive = live.includes(s);
    const where = s.folder_id ? `/?folder=${s.folder_id}` : `/items/${s.item_id}`;
    return (
      <li class="share-row card">
        <div class="share-row-head">
          {s.kind === 'folder' ? (
            <Tile folder={{ color: s.color ?? 'grey', icon: s.icon ?? 'folder' }} />
          ) : (
            <span class="site-icon note-icon" aria-hidden="true"><Icon name={s.kind === 'note' ? 'note' : 'link'} size={12} /></span>
          )}
          <span class="share-row-text">
            <a href={where}><strong>{s.title || s.name || 'Untitled'}</strong></a>
            <span class="muted">
              {' · '}
              {s.kind === 'folder' ? `folder${s.title && s.title !== s.name ? ` ${s.name}` : ''}, ${s.items} ${s.items === 1 ? 'item' : 'items'}` : s.kind}
              {' · '}made {formatDate(s.created_at)} · {shareStatus(s, now)}
            </span>
          </span>
        </div>
        {isLive && (
          <div class="share-row-actions">
            <code id={`share-${s.id}`} class="share-url">{shareUrl(props.origin, s.token)}</code>
            <button type="button" class="small" data-copy={`#share-${s.id}`}>Copy link</button>
            <form method="post" action={`/shares/${s.id}/revoke`} data-confirm="Stop sharing? The link stops working at once.">
              <button type="submit" class="small quiet danger">Stop sharing</button>
            </form>
          </div>
        )}
      </li>
    );
  };
  return (
    <Layout title="Shared links" user={props.user} nav="shares">
      <section class="shares">
        <h1>Shared links</h1>
        <Flash message={props.message} />
        <p class="hint">
          Anyone with a link sees a read-only copy of what it shares, without an account. A shared folder is live: adding a
          clip to it puts it on the link. Share a folder from its ⋮ menu in the sidebar, or a clip or note from its page.
        </p>
        <h2>Active</h2>
        <ul class="plain-list">
          {live.map(row)}
          {live.length === 0 && <li class="muted">No active links.</li>}
        </ul>
        {ended.length > 0 && (
          <>
            <h2>Ended</h2>
            <ul class="plain-list">{ended.map(row)}</ul>
          </>
        )}
      </section>
    </Layout>
  );
}

/** Sharing a folder or item: the form for a new link, or the link it already has. */
export function ShareFormPage(props: {
  user: User;
  target: { kind: 'folder' | 'clip' | 'note'; id: number; name: string; items: number };
  live: Share | undefined;
  origin: string;
  back: string;
  message?: string;
}) {
  const { target, live } = props;
  const field = target.kind === 'folder' ? 'folder' : 'item';
  return (
    <Layout title="Share" user={props.user} nav="shares">
      <section class="shares share-form">
        <a class="back" href={props.back}>
          <Icon name="chevron-left" />
          Back
        </a>
        <h1>Share: {target.name || 'Untitled'}</h1>
        <Flash message={props.message} />
        {live ? (
          <section class="card new-link">
            <p>
              <strong>Anyone with this link can see {target.kind === 'folder' ? 'this folder' : `this ${target.kind}`}.</strong>
              <br />
              <span class="hint">{shareStatus(live)}. All your links are on <a href="/shares">Shared links</a>.</span>
            </p>
            <div class="key-box">
              <code id="share-link">{shareUrl(props.origin, live.token)}</code>
              <button type="button" class="small" data-copy="#share-link">Copy</button>
            </div>
            <form method="post" action={`/shares/${live.id}/revoke`} data-confirm="Stop sharing? The link stops working at once.">
              <input type="hidden" name="back" value={props.back} />
              <button type="submit" class="small quiet danger">Stop sharing</button>
            </form>
          </section>
        ) : (
          <form method="post" action="/shares" class="card stack share-new">
            <input type="hidden" name={field} value={String(target.id)} />
            <input type="hidden" name="back" value={props.back} />
            <p class="hint">
              {target.kind === 'folder'
                ? `Anyone with the link sees the ${target.items} ${target.items === 1 ? 'item' : 'items'} in this folder as read-only copies, without an account. It stays live: what you add to the folder later is shared too.`
                : 'Anyone with the link sees a read-only copy, without an account.'}{' '}
              {target.kind !== 'note' && 'Your own notes on clips are never shown.'}
            </p>
            <label>
              <span>Title <span class="hint">(optional)</span></span>
              <input name="title" maxlength={120} placeholder={target.name} />
            </label>
            <label>
              <span>Message <span class="hint">(optional, shown at the top)</span></span>
              <textarea name="message" rows={3} maxlength={1000} placeholder="e.g. The taps and tiles we talked about."></textarea>
            </label>
            <label>
              Link works for
              <select name="expires">
                <option value="">Until I stop it</option>
                <option value="1">1 day</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
              </select>
            </label>
            <div class="row end">
              <a class="button quiet" href={props.back}>Cancel</a>
              <button type="submit" class="primary">
                <Icon name="link" />
                Create link
              </button>
            </div>
          </form>
        )}
      </section>
    </Layout>
  );
}
