import { isBookmark, type FolderRef, type Item, type ItemSummary } from '../store/items.ts';
import type { Folder, FolderWithCount } from '../store/folders.ts';
import type { ApiToken } from '../auth/users.ts';
import type { Passkey } from '../auth/passkeys.ts';
import { Flash, Layout } from './layout.tsx';
import { DefaultSubmit, Icon, ItemList, LookPicker, Pager, SelectionBar, Logo, FolderPicker, SiteIcon, Tile } from './components.tsx';
import { notePdfs, renderNote } from './markdown.ts';
import type { NoteFile } from '../store/assets.ts';
import { formatBytes, formatDate, formatDateTime, hostname, timeAgo } from './util.ts';
import { raw } from 'hono/html';
import { staticUrl } from '../static.ts';
import { config } from '../config.ts';
import { VERSION } from '../log.ts';
import { MailInSection, type MailInView } from './mailin.tsx';

type User = { id: number; username: string; role: string };

// --- login -----------------------------------------------------------------------------------

export function LoginPage({ error, next, message }: { error?: string; next?: string; message?: string }) {
  return (
    <Layout title="Sign in">
      <div class="auth-page">
        <div class="auth-brand">
          <p class="auth-name">
            <Logo size={36} />
            Snaffle
          </p>
          <p class="muted">Keep what you read.</p>
        </div>
        <section class="card stack">
          <h1>Sign in</h1>
          <Flash error={error} message={message} />
          <form method="post" action="/login" class="stack">
            <input type="hidden" name="next" value={next ?? '/'} />
            <label class="field">
              Username
              <input name="username" autocomplete="username webauthn" required autofocus />
            </label>
            <label class="field">
              Password
              <input name="password" type="password" autocomplete="current-password" required />
            </label>
            <button type="submit" class="primary">Sign in</button>
          </form>
          <div class="divider"><span>or</span></div>
          <button type="button" id="passkey-login" data-next={next ?? '/'}>
            Sign in with a passkey
          </button>
          <p class="passkey-error flash error" hidden></p>
        </section>
        <p class="auth-foot muted">No account? Ask the person who runs this server for an invite.</p>
      </div>
    </Layout>
  );
}

// --- first-run setup ---------------------------------------------------------------------------

export function SetupPage(props: { keyGenerated: boolean; error?: string; code?: string; username?: string }) {
  return (
    <Layout title="Set up">
      <section class="login setup-form card stack">
        <h1>Set up Snaffle</h1>
        <Flash error={props.error} />
        <form method="post" action="/setup" class="stack">
          <label class="field">
            Setup code
            <input
              id="setup-code"
              name="code"
              value={props.code ?? ''}
              inputmode="numeric"
              autocomplete="one-time-code"
              placeholder="0000-0000-0000"
              aria-describedby="setup-code-hint"
              required
              autofocus
            />
          </label>
          <p class="hint" id="setup-code-hint">
            It's in the server's log (for Docker: <code>docker compose logs app</code>, or your host's log view), and
            proves you run this server.
          </p>
          <label class="field">
            Username
            <input name="username" value={props.username ?? ''} autocomplete="username" required />
          </label>
          <label class="field">
            Password (10+ characters)
            <input name="password" type="password" autocomplete="new-password" minlength={10} required />
          </label>
          <label class="field">
            Repeat password
            <input name="password2" type="password" autocomplete="new-password" minlength={10} required />
          </label>
          <button type="submit" class="primary">Create admin account</button>
        </form>

        <details class="setup-restore">
          <summary>Moving from another server? Restore a backup</summary>
          {props.keyGenerated ? (
            <p class="hint">
              To restore a backup, this server must use your old server's key: set <code>ENCRYPTION_KEY</code> to that key
              in your host's settings, restart the server, and come back to this page.
            </p>
          ) : (
            <form id="restore-form" class="stack">
              <p class="hint">
                Enter the setup code above, then choose a backup from your old server (Admin → Download backup). Every
                account and everyone's clips come with it. This server's <code>ENCRYPTION_KEY</code> must be the{' '}
                <strong>same</strong> as the old one's.
              </p>
              <input type="file" id="restore-file" accept=".tar.gz,.tgz,application/gzip" aria-label="Backup file" required />
              <button type="submit">Restore backup</button>
              <p class="restore-status flash" hidden></p>
            </form>
          )}
        </details>
      </section>
    </Layout>
  );
}

/** Right after setup, when the server created its own key: the one thing the owner must keep. */
export function SetupKeyPage({ encryptionKey }: { encryptionKey: string }) {
  return (
    <Layout title="Save your encryption key">
      <section class="setup card stack">
        <h1>Save your encryption key</h1>
        <p class="hint">
          Your account is ready. This key encrypts all your clips, notes and backups. If it's lost, nobody can recover the
          data.
        </p>
        <div class="key-box">
          <code id="encryption-key">{encryptionKey}</code>
          <button type="button" class="small" data-copy="#encryption-key">Copy</button>
        </div>
        <ol class="setup-steps">
          <li>Store it in your password manager.</li>
          <li>
            Add it to your host's settings as a secret environment variable named <code>ENCRYPTION_KEY</code> (replacing{' '}
            <code>REPLACE_ME</code> if it's there) and redeploy. With Docker Compose: put it in <code>.env</code>, then run{' '}
            <code>docker compose up -d</code>.
          </li>
        </ol>
        <p class="flash notice">
          The server holds this key only in memory. If it restarts before step 2, it stays locked until you add the key.
          Settings shows the key again until then.
        </p>
        <form method="get" action="/settings" class="stack">
          <input type="hidden" name="welcome" value="1" />
          <label class="check">
            <input type="checkbox" required />
            I've saved the encryption key somewhere safe
          </label>
          <button type="submit" class="primary">Continue</button>
        </form>
      </section>
    </Layout>
  );
}

// --- home: search + list ---------------------------------------------------------------------

export type HomeProps = {
  user: User;
  folders: FolderWithCount[];
  total: number;
  unfiled: number;
  query: string;
  folderParam: string; // '' | 'none' | id
  kind: string; // '' | 'clip' | 'note'
  heading: string;
  /** The folder being shown. */
  openFolder?: Folder;
  error?: string;
  /** Folders whose name or description matches the search; shown above the results. */
  matchedFolders: FolderWithCount[];
  items: ItemSummary[];
  /** How many match (all pages), this page (from 1), and the address of another page. */
  matching: number;
  page: number;
  pageSize: number;
  pageHref: (page: number) => string;
};

export function Results(
  props: Pick<HomeProps, 'matchedFolders' | 'items' | 'query' | 'matching' | 'page' | 'pageSize' | 'pageHref'>,
) {
  const matched = props.matchedFolders;
  return (
    <div id="results">
      {matched.length > 0 && (
        <nav class="folder-matches" aria-label="Matching folders">
          <span class="label">Matching folders</span>
          {matched.map((t) => (
            <a href={`/?folder=${t.id}`} class="folder-chip" title={t.description || undefined}>
              <Tile folder={t} size="sm" />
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
        <>
          <ItemList items={props.items}>
            <Pager page={props.page} pageSize={props.pageSize} total={props.matching} href={props.pageHref} />
          </ItemList>
        </>
      )}
    </div>
  );
}

function countLabel(props: Pick<HomeProps, 'query' | 'matching'>) {
  if (props.query) {
    const m = props.matching;
    return `${m} ${m === 1 ? 'result' : 'results'} for “${props.query}”`;
  }
  const n = props.matching;
  return `${n} ${n === 1 ? 'clip or note' : 'clips and notes'}`;
}

/** The count under the heading; live search replaces it along with the results. */
export function ListCount(props: Pick<HomeProps, 'query' | 'matching'>) {
  return (
    <span id="list-count">{countLabel(props)}</span>
  );
}

type FolderStats = { items: number; elsewhere: number };

/** What deleting a folder does to its items, in words. */
function folderFate({ items, elsewhere }: FolderStats): string {
  const rest = items - elsewhere;
  return items === 0
    ? 'It holds nothing.'
    : elsewhere === 0
      ? `${items === 1 ? 'Its item is kept, in' : `Its ${items} items are kept, in`} “No folder”.`
      : rest === 0
        ? `${items === 1 ? 'Its item is kept: it is' : `Its ${items} items are kept: they are all`} in other folders too.`
        : `Its ${items} items are kept. ${elsewhere} ${elsewhere === 1 ? 'is' : 'are'} in other folders too; the other ${rest} ${rest === 1 ? 'goes' : 'go'} to “No folder”.`;
}

/**
 * The folder dialog's contents, loaded into #folder-dialog. New folder (no `folder`, from the
 * sidebar's New folder…): name, description, colour and icon, then Create folder. Edit folder
 * (from a folder's menu): the same, filled in, then Save; or, opened with Delete folder, the
 * question whether to delete it, saying what happens to its items. `back` (filled in by app.js)
 * is the library page to return to.
 */
export function FolderDialog({ folder, stats, deleting = false }: { folder?: Folder; stats?: FolderStats; deleting?: boolean }) {
  const color = folder?.color ?? 'blue';
  const icon = folder?.icon ?? 'folder';
  return (
    <form method="post" action={folder ? `/folders/${folder.id}` : '/folders'} class="folder-dialog-form stack">
      <input type="hidden" name="back" value="" />
      <div class="edit-step stack" hidden={deleting}>
        <DefaultSubmit />
        <h2>{folder ? 'Edit folder' : 'New folder'}</h2>
        <div class="row folder-name-row">
          <span class="tile lg look-preview" data-color={color} aria-hidden="true">
            <Icon name={icon} />
          </span>
          <label class="wide">
            Name
            <input name="name" value={folder?.name ?? ''} required />
          </label>
        </div>
        <label>
          Description
          <textarea name="description" rows={2} placeholder="What goes in this folder (optional)">
            {folder?.description ?? ''}
          </textarea>
        </label>
        <LookPicker color={color} icon={icon} idPrefix={folder ? `folder-${folder.id}` : 'folder-new'} />
        <div class="row end">
          <button type="button" data-close-dialog>Cancel</button>
          <button type="submit" class="primary">{folder ? 'Save' : 'Create folder'}</button>
        </div>
      </div>
      {folder && (
        <div class="delete-step stack" hidden={!deleting}>
          <h2>Delete the folder “{folder.name}”?</h2>
          <p>{folderFate(stats ?? { items: 0, elsewhere: 0 })}</p>
          <div class="row end">
            <button type="button" data-close-dialog>Cancel</button>
            <button type="submit" formaction={`/folders/${folder.id}/delete`} formnovalidate class="primary danger-fill">
              Delete folder
            </button>
          </div>
        </div>
      )}
    </form>
  );
}

/** The sidebar's folders, with counts. Live search and pane saves replace it (hx-select-oob). */
export function FoldersNav(props: Pick<HomeProps, 'folders' | 'total' | 'unfiled' | 'query' | 'folderParam'>) {
  const link = (folder: string) => {
    const p = new URLSearchParams();
    if (folder) p.set('folder', folder);
    if (props.query) p.set('q', props.query);
    const s = p.toString();
    return s ? `/?${s}` : '/';
  };
  return (
    <nav class="folders-nav" id="folders-nav" aria-label="Folders">
      <a href={link('')} class={props.folderParam === '' ? 'active' : ''} title="Everything">
        <span class="tile" aria-hidden="true"><Icon name="library" /></span>
        <span class="name">Everything</span> <span class="count">{props.total}</span>
      </a>
      <a href={link('none')} class={props.folderParam === 'none' ? 'active' : ''} title="No folder">
        <span class="tile" aria-hidden="true"><Icon name="inbox" /></span>
        <span class="name">No folder</span> <span class="count">{props.unfiled}</span>
      </a>
      <h2>Folders</h2>
      {props.folders.map((t) => (
        <div class="folder-row">
          <a href={link(String(t.id))} class={props.folderParam === String(t.id) ? 'active' : ''} title={t.description ? `${t.name}: ${t.description}` : t.name}>
            <Tile folder={t} />
            <span class="name">{t.name}</span>
            {t.shared ? (
              <span class="shared-mark" title="Shared by link: what you add here is shared too" aria-label="shared">
                <Icon name="link" size={12} />
              </span>
            ) : null}{' '}
            <span class="count">{t.item_count}</span>
          </a>
          {/* Edit and delete open #folder-dialog (app.js). */}
          <details class="popover folder-menu">
            <summary class="icon-only" aria-label={`Options for ${t.name}`} title="Folder options">
              <Icon name="ellipsis-vertical" />
            </summary>
            <div class="folder-menu-list card" role="menu" aria-label={t.name}>
              <button type="button" role="menuitem" class="menu-item" data-folder-dialog={`/folders/${t.id}/edit`}>
                <Icon name="pencil" size={15} />
                Edit folder…
              </button>
              {config.sharing && (
                <a role="menuitem" class="menu-item" href={`/shares/new?folder=${t.id}`}>
                  <Icon name="link" size={15} />
                  {t.shared ? 'Shared link…' : 'Share folder…'}
                </a>
              )}
              <button type="button" role="menuitem" class="menu-item danger" data-folder-dialog={`/folders/${t.id}/edit?delete`}>
                <Icon name="trash" size={15} />
                Delete folder
              </button>
            </div>
          </details>
        </div>
      ))}
    </nav>
  );
}

/** The library's bar beside the logo: what is shown (folder or view, count), search, reading pane. */
function LibraryBar(props: HomeProps) {
  const folder = props.openFolder;
  return (
    <div class="library-bar">
      <div class="library-head">
        {folder && <Tile folder={folder} size="lg" />}
        <div class="library-head-text">
          <h1 title={folder?.description || undefined}>{props.heading}</h1>
          <p>
            <ListCount query={props.query} matching={props.matching} />
            {folder?.description && <span class="folder-description"> · {folder.description}</span>}
          </p>
        </div>
      </div>
      <form
        class="search"
        action="/"
        method="get"
        hx-get="/"
        hx-target="#results"
        hx-select="#results"
        hx-select-oob="#list-count,#folders-nav"
        hx-swap="outerHTML"
        hx-push-url="true"
        hx-trigger="input delay:250ms, submit"
      >
        <input
          type="search"
          name="q"
          value={props.query}
          placeholder={folder ? `Search in ${folder.name}` : 'Search clips and notes'}
          aria-label={folder ? `Search in ${folder.name}` : 'Search'}
          autofocus
        />
        {props.kind && <input type="hidden" name="kind" value={props.kind} />}
        {props.folderParam && <input type="hidden" name="folder" value={props.folderParam} />}
      </form>
      {/* app.js remembers the choice; wide screens only (phones open the clip page). */}
      <button type="button" class="pane-toggle" aria-pressed="false" aria-label="Reading pane" title="Reading pane" hidden>
        <Icon name="panel-right" />
      </button>
    </div>
  );
}

export function HomePage(props: HomeProps) {
  return (
    <Layout title={props.heading} user={props.user} nav="library" toolbar={<LibraryBar {...props} />}>
      <div class="home">
        <aside class="sidebar">
          <FoldersNav {...props} />
          {/* Opens the folder dialog, as Edit folder does (app.js). As a rail, it's a + alone (its
              words stay for screen readers). */}
          <button type="button" class="new-folder button dashed" data-folder-dialog="/folders/new">
            <span class="nf-plus">
              <Icon name="plus" />
            </span>
            <span class="nf-words">New folder…</span>
          </button>
          {/* Folders by their tiles alone, for a wider list (app.js remembers it; 900 px and up).
              With the pane open in a narrow window the sidebar starts as a rail; this opens it out. */}
          <button type="button" class="rail-toggle quiet" aria-pressed="false" aria-label="Folders as icons" title="Folders as icons" hidden>
            <span class="rail-off">
              <Icon name="panel-left-close" />
            </span>
            <span class="rail-on">
              <Icon name="panel-left-open" />
            </span>
          </button>
        </aside>
        <section class="content">
          <Flash error={props.error} />
          <Results {...props} />
          <SelectionBar folders={props.folders} back={props.pageHref(props.page)} />
        </section>
        {/* Between the list and the reading pane: drag (or arrow keys) to share the width between
            them; double-click puts it back (app.js). Out of the grid's flow, in the gap. */}
        <div class="pane-split" role="separator" aria-orientation="vertical" aria-label="Resize the list and reading pane" aria-controls="pane" tabindex={0} title="Drag to resize (double-click to reset)" hidden></div>
        {/* The reading pane: a clip opens here (hx-boost keeps its links and forms in the pane). */}
        <aside id="pane" class="reading-pane" aria-label="Reading pane" hx-boost="true" hx-target="#pane" hx-swap="innerHTML scroll:top" hx-push-url="false">
          <PaneEmpty />
        </aside>
      </div>
      <dialog id="folder-dialog" class="folder-dialog card" aria-label="Folder"></dialog>
    </Layout>
  );
}

// --- item detail -----------------------------------------------------------------------------

export function PaneEmpty() {
  return <p class="pane-empty">Choose a clip or note to read it here.</p>;
}

type ClipViewProps = {
  user: User;
  item: Item;
  folders: Folder[];
  /** The item's folders, the one it has been in longest first. */
  itemFolders: FolderRef[];
  archived: { count: number; bytes: number };
  view?: string;
  message?: string;
  /** The note's own files: pictures' widths (sized as the editor did), PDFs' sizes. */
  files?: Map<string, NoteFile>;
  /** The PDF to show (?pdf=), if the note has several. */
  pdf?: string;
};

export function ItemPage(props: ClipViewProps) {
  return (
    <Layout title={props.item.title} user={props.user} nav="library">
      <ClipView {...props} />
    </Layout>
  );
}

/** A clip or note: the clip page, and the library's reading pane (`pane`: previous, next and close
 * instead of the back link). */
export function ClipView(props: ClipViewProps & { pane?: boolean }) {
  const { user, item, folders, itemFolders, archived, message, pane } = props;
  const isClip = item.kind === 'clip';
  const pageUrl = `/u/${user.id}/items/${item.id}/page`;
  const assetBase = `/u/${user.id}/items/${item.id}/`;
  const folder = itemFolders[0];
  const host = hostname(item.url);
  let missing: { url: string; reason: string }[] = [];
  try {
    missing = item.missing ? JSON.parse(item.missing) : [];
  } catch {
    /* ignore */
  }
  // A clip shows the page as saved, or its readable text: whichever it has, the page by default.
  const hasPage = isClip && !!item.page_file;
  const hasText = isClip && !!item.text;
  // A clipped PDF shows the PDF instead (its words are for search).
  const view = item.pdf_asset ? null : hasPage && (props.view !== 'text' || !hasText) ? 'page' : hasText ? 'text' : null;
  const bookmark = isBookmark(item);
  return (
      <article class="item-page" data-item={String(item.id)}>
        <div class="clip-toolbar">
          {pane ? (
            <>
              <button type="button" class="small quiet icon-only" data-pane-step="-1" aria-label="Previous" title="Previous">
                <Icon name="chevron-up" />
              </button>
              <button type="button" class="small quiet icon-only" data-pane-step="1" aria-label="Next" title="Next">
                <Icon name="chevron-down" />
              </button>
              <a class="button small quiet" href={`/items/${item.id}`} target="_top" title="Open as page" data-pane-open>
                <Icon name="maximize" size={14} />
                <span class="tb-words">Open as page</span>
              </a>
            </>
          ) : (
            <a class="back" href={folder ? `/?folder=${folder.id}` : '/'}>
              <Icon name="chevron-left" />
              {folder ? (<><Tile folder={folder} size="sm" />{folder.name}</>) : 'Library'}
            </a>
          )}
          <span class="spacer"></span>
          {/* Enter in a field submits with the form's first submit button, here or inside it:
              this must be Save, never Delete below. */}
          <DefaultSubmit form="item-form" />
          {config.sharing && (
            <a class="button small" href={`/shares/new?item=${item.id}`} target="_top">
              <Icon name="link" />
              Share
            </a>
          )}
          <a class="button small" href={`/items/${item.id}/print`} target="_blank" title="Export PDF">
            <Icon name="download" />
            <span class="tb-words">Export PDF</span>
          </a>
          <button
            type="submit"
            form="item-form"
            formaction={`/items/${item.id}/delete`}
            class="small quiet danger"
            data-confirm={`Delete "${item.title}"? This can't be undone.`}
          >
            <Icon name="trash" />
            Delete
          </button>
        </div>
        <Flash message={message} />
        <form id="item-form" method="post" action={`/items/${item.id}`} class="clip-head-form" data-save-shortcut>
          <DefaultSubmit />
          <div class="clip-head">
            {isClip ? <SiteIcon item={item} host={host} /> : <span class="site-icon note-icon" aria-hidden="true"><Icon name="note" /></span>}
            <div class="clip-head-text">
              {/* Wraps like a heading (a one-line field cut long titles off); Enter saves. */}
              <textarea name="title" rows={1} class="title-input" aria-label="Title" required data-enter-submits>
                {item.title}
              </textarea>
              <p class="clip-meta">
                {isClip && item.url && (
                  <a href={item.url} target="_blank" rel="noopener noreferrer">
                    {host}
                    <Icon name="external" size={12} />
                  </a>
                )}
                {!isClip && <span>Note you wrote</span>}
                {item.byline && <span>By {item.byline}</span>}
                <span title={formatDateTime(item.created_at)}>
                  {bookmark ? 'Bookmarked' : isClip ? 'Saved' : 'Written'} {formatDateTime(item.created_at)}
                </span>
                {isClip && item.page_bytes && (
                  <span title={`Page plus ${archived.count} archived images, fonts and other files`}>
                    {formatBytes(item.page_bytes + archived.bytes)}
                  </span>
                )}
              </p>
              <FolderPicker folders={folders} selected={itemFolders.map((f) => f.id)} saveOnClose />
            </div>
          </div>
          {isClip && (
            <div class="field note-field note-callout" data-editing={item.note ? undefined : ''}>
              <label for="item-note" class="visually-hidden">Note</label>
              {/* Reading view with working links; Edit (app.js) swaps in the textarea. */}
              {item.note && <div class="note-view md">{renderNote(item.note)}</div>}
              {item.note && (
                <button type="button" class="quiet small note-edit" aria-label="Edit note">
                  <Icon name="pencil" />
                </button>
              )}
              <textarea id="item-note" name="note" rows={2} placeholder="Add a note: why you clipped this…">
                {item.note}
              </textarea>
            </div>
          )}
          {!isClip && (
            <section class="card clip-card">
              <div class="field note-field" data-editing={item.note ? undefined : ''} {...editorAttrs(assetBase, item.id)}>
                <div class="clip-band">
                  <label for="item-note">Note</label>
                  <span class="spacer"></span>
                  <NoteModeSwitch />
                  {item.note && (
                    <button type="button" class="quiet small note-edit">
                      <Icon name="pencil" />
                      Edit
                    </button>
                  )}
                </div>
                {item.note && <div class="note-view md long">{renderNote(item.note, { assetBase, files: props.files })}</div>}
                <textarea id="item-note" name="note" rows={14} class="md-source">{item.note}</textarea>
                <NoteTools />
              </div>
            </section>
          )}
          <div class="save-row">
            <a class="button quiet" href={`/items/${item.id}`}>Cancel</a>
            <button type="submit" class="primary">
              <Icon name="save" stroke={2.5} />
              Save
            </button>
          </div>
        </form>
        {!isClip && props.files && (
          <PdfPanel item={item} assetBase={assetBase} files={props.files} pdfs={notePdfs(item.note, props.files)} chosen={props.pdf} />
        )}
        {isClip && item.pdf_asset && props.files?.has(item.pdf_asset) && (
          <PdfPanel item={item} assetBase={assetBase} files={props.files} pdfs={[{ id: item.pdf_asset, name: pdfFileName(item) }]} heading="Saved PDF" />
        )}
        {bookmark && (
          <p class="muted bookmark-only">
            A bookmark: only the address was saved, not the page.{' '}
            <a href={item.url!} target="_blank" rel="noopener noreferrer">Open {host}</a>
          </p>
        )}
        {view && (
          <section class="card clip-card snapshot">
            <div class="clip-band">
              {hasPage && hasText ? (
                <nav class="view-switch" aria-label="Show">
                  <a href={`/items/${item.id}`} aria-current={view === 'page' ? 'page' : undefined}>
                    <Icon name="monitor" size={14} />
                    Page as saved
                  </a>
                  <a href={`/items/${item.id}?view=text`} aria-current={view === 'text' ? 'page' : undefined}>
                    <Icon name="note" size={14} />
                    Readable text
                  </a>
                </nav>
              ) : (
                <h2>{view === 'page' ? 'Page as saved' : 'Saved text'}</h2>
              )}
              <span class="spacer"></span>
              {view === 'page' && missing.length > 0 && (
                <details class="missing">
                  <summary>
                    Incomplete: {missing.length} {missing.length === 1 ? 'part' : 'parts'} <span class="link-like">Details</span>
                  </summary>
                  <div class="missing-pop status warn">
                    <p>These parts of the page couldn't be archived. They're left out of the saved copy, which never loads anything from the original site.</p>
                    <ul>
                      {missing.map((m) => (
                        <li>
                          <span class="missing-url">{m.url}</span> <span class="muted">({m.reason})</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </details>
              )}
              {view === 'page' && (
                <a class="open-full" href={pageUrl} target="_blank">
                  <Icon name="maximize" size={14} />
                  Open full size
                </a>
              )}
            </div>
            {view === 'page' ? (
              <div class="frame-viewport" data-snapshot-frame>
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

// --- export (print / Save as PDF) ------------------------------------------------------------

/**
 * The clip's details for the top of an export: title, site, date, folder, address and note.
 * iconSrc: where the site icon loads from (differs between the print page and the saved page).
 */
export function ClipDetails(props: { item: Item; folders: FolderRef[]; iconSrc: string | null }) {
  const { item, folders, iconSrc } = props;
  const isClip = item.kind === 'clip';
  const host = hostname(item.url);
  const site = item.site_name || host;
  return (
    <header class="clip-details">
      <h1>{item.title || 'Untitled'}</h1>
      <p class="cd-meta">
        {isClip && site && (
          <span class="cd-site">
            {iconSrc ? (
              <img class="cd-icon" src={iconSrc} alt="" width={16} height={16} />
            ) : (
              <span class="cd-icon letter" aria-hidden="true">{(host || site).charAt(0).toUpperCase()}</span>
            )}
            {site}
          </span>
        )}
        {item.byline && <span>By {item.byline}</span>}
        <span>{isClip ? 'Clipped' : 'Written'} {formatDate(item.created_at)}</span>
        {folders.length > 0 && <span>{folders.length === 1 ? 'Folder' : 'Folders'}: {folders.map((f) => f.name).join(', ')}</span>}
      </p>
      {isClip && item.url && (
        <p class="cd-url">
          <a href={item.url}>{item.url}</a>
        </p>
      )}
      {isClip && item.note.trim() && (
        <div class="cd-note">
          <span class="cd-note-label">Note</span>
          <div class="md">{renderNote(item.note)}</div>
        </div>
      )}
    </header>
  );
}

/** The strip across the top of both exports: switch between them, print, or go back. Links
 * open in place (the saved page opens links in a new tab otherwise). */
export function PrintToolbar(props: { itemId: number; current: 'readable' | 'saved'; savedUrl: string | null }) {
  const choice = (which: 'readable' | 'saved', href: string, label: string) =>
    props.current === which ? (
      <span class="current" aria-current="page">{label}</span>
    ) : (
      <a href={href} target="_self">{label}</a>
    );
  return (
    <nav class="print-toolbar" aria-label="Export">
      {choice('readable', `/items/${props.itemId}/print`, 'Readable text')}
      {props.savedUrl && choice('saved', props.savedUrl, 'Page as saved')}
      <span class="spacer"></span>
      <button type="button" class="print-button" data-print>Print or save as PDF</button>
      <a href={`/items/${props.itemId}`} target="_self">Back to the clip</a>
    </nav>
  );
}

/** Readable export: the clip's details, then its text (a note's text for notes). Opens the print dialog. */
export function PrintPage(props: { item: Item; folders: FolderRef[]; savedPageUrl: string | null; assetBase: string; files?: Map<string, NoteFile> }) {
  const { item, folders, savedPageUrl } = props;
  const isClip = item.kind === 'clip';
  const paragraphs = (isClip ? item.text : '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en" class="print-doc" data-autoprint="">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{item.title || 'Untitled'}</title>
          <link rel="icon" href={staticUrl('icon.svg')} type="image/svg+xml" />
          <link rel="stylesheet" href={staticUrl('snaffle.css')} />
          <link rel="stylesheet" href={staticUrl('print.css')} />
          <script src={staticUrl('app.js')} defer></script>
        </head>
        <body>
          <PrintToolbar itemId={item.id} current="readable" savedUrl={savedPageUrl} />
          <main class="print-body">
            <ClipDetails item={item} folders={folders} iconSrc={item.icon_asset ? `/items/${item.id}/icon` : null} />
            <div class="print-text">
              {isClip ? (
                paragraphs.length ? paragraphs.map((p) => <p>{p}</p>) : <p class="print-empty">No text was saved with this clip.</p>
              ) : (
                <div class="md">{renderNote(item.note, { assetBase: props.assetBase, files: props.files })}</div>
              )}
            </div>
          </main>
        </body>
      </html>
    </>
  );
}

/** Under a note being edited: Add picture (also paste or drop one into the text; app.js) and the
 * markdown hint. */
/** A clipped PDF's file name: the address's last part, else the title. */
export function pdfFileName(item: Item): string {
  let last = '';
  try {
    last = decodeURIComponent(new URL(item.url ?? '').pathname.split('/').pop() ?? '');
  } catch {
    /* not an address */
  }
  if (/\.pdf$/i.test(last)) return last;
  return `${(item.title || 'Document').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120)}.pdf`;
}

/**
 * A note's PDFs, below it: the browser's own viewer in a frame, a switch when there are several
 * (links, so it works without JavaScript; app.js swaps the frame instead), Open and Download.
 * Phones and tablets, which don't show a PDF in a frame, get a card with Open PDF instead (CSS).
 */
export function PdfPanel(props: {
  item: Item;
  assetBase: string;
  /** Where a PDF's tab links (without JavaScript); the item's page by default. */
  tabHref?: (pdfId: string) => string;
  files: Map<string, NoteFile>;
  pdfs: { id: string; name: string }[];
  chosen?: string;
  /** In place of the PDF's name, when there's one (a clipped PDF: "Saved PDF"). */
  heading?: string;
}) {
  const { item, assetBase, files, pdfs } = props;
  if (!pdfs.length) return null;
  const shown = pdfs.find((p) => p.id === props.chosen) ?? pdfs[0]!;
  const name = (id: string) => pdfs.find((p) => p.id === id)!.name;
  const url = (id: string) => `${assetBase}asset/${id}?name=${encodeURIComponent(name(id))}`;
  const download = (p: { id: string; name: string }) => `${assetBase}asset/${p.id}?download=${encodeURIComponent(p.name)}`;
  const facts = (id: string) => {
    const f = files.get(id)!;
    return [formatBytes(f.bytes), f.pages ? `${f.pages} ${f.pages === 1 ? 'page' : 'pages'}` : ''].filter(Boolean).join(' · ');
  };
  return (
    <section class="card clip-card snapshot pdf-panel" data-pdf-panel>
      <div class="clip-band">
        {pdfs.length > 1 ? (
          <nav class="view-switch pdf-switch" aria-label="PDF">
            {pdfs.map((p) => (
              <a
                href={props.tabHref?.(p.id) ?? `/items/${item.id}?pdf=${p.id}`}
                data-pdf-tab={p.id}
                data-src={url(p.id)}
                data-download={download(p)}
                data-facts={facts(p.id)}
                aria-current={p.id === shown.id ? 'page' : undefined}
              >
                {p.name}
              </a>
            ))}
          </nav>
        ) : (
          <h2 class="pdf-title">{props.heading ?? shown.name}</h2>
        )}
        <span class="spacer"></span>
        <a class="button small" href={url(shown.id)} target="_blank" rel="noopener" data-pdf-open>
          <Icon name="external" />
          Open
        </a>
        <a class="button small" href={download(shown)} data-pdf-download>
          <Icon name="download" />
          Download
        </a>
      </div>
      <div class="pdf-frame">
        <iframe src={url(shown.id)} title={shown.name} loading="lazy"></iframe>
      </div>
      <div class="pdf-card">
        <span class="pdf-card-icon" aria-hidden="true">PDF</span>
        <div class="pdf-card-text">
          <strong data-pdf-name>{shown.name}</strong>
          <span data-pdf-facts>{facts(shown.id)}</span>
        </div>
        <a class="button primary" href={url(shown.id)} target="_blank" rel="noopener" data-pdf-open>
          Open PDF
        </a>
      </div>
    </section>
  );
}

function NoteTools() {
  return (
    <div class="md-tools">
      <button type="button" class="small md-add-picture">
        <Icon name="image-plus" />
        Add picture or PDF
      </button>
      <input type="file" accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.pdf" class="md-picture-file" hidden />
      <p class="hint md-hint">
        <span class="md-hint-source">Markdown works: **bold**, *italic*, # heading, - list, | table |, [link](https://…)</span>
        <span class="md-hint-formatted">Type / for headings, lists, tables, pictures and PDFs</span> · ⌘ or Ctrl + Enter saves
      </p>
      <p class="hint md-error" role="status"></p>
    </div>
  );
}

/** Formatted (the editor) or Markdown (the source), while a note is edited. Shown once the
 * editor has loaded (app.js). */
function NoteModeSwitch() {
  return (
    <span class="view-switch md-mode" role="group" aria-label="Edit as">
      <button type="button" data-md-mode="formatted">Formatted</button>
      <button type="button" data-md-mode="markdown">Markdown</button>
    </span>
  );
}

/** What the note field needs to load the formatted editor (app.js) and show its pictures. */
const editorAttrs = (assetBase: string | null, itemId: number | null) => ({
  'data-editor-src': staticUrl('editor.js'),
  'data-editor-css': staticUrl('editor.css'),
  'data-item': itemId ?? undefined,
  'data-asset-base': assetBase ?? undefined,
});

// --- new note --------------------------------------------------------------------------------

export function NewNotePage({ user, folders, folderIds, error, url = '' }: { user: User; folders: Folder[]; folderIds: number[]; error?: string; url?: string }) {
  return (
    <Layout title="New note" user={user} nav="library">
      <section class="item-page">
        <h1>New note</h1>
        <Flash error={error} />
        <form method="post" action="/notes" class="stack card" data-save-shortcut>
          <input name="title" placeholder="Title" class="title-input" aria-label="Title" required={!url} autofocus data-note-title />
          {/* Filled in, the note is saved as a bookmark of that page (a clip with no saved copy). */}
          <details class="note-address" data-note-address open={!!url || undefined}>
            <summary class="link">
              <Icon name="link" size={14} />
              Add a web address
            </summary>
            <label>
              Web address
              <input type="url" name="url" value={url} placeholder="https://…" autocomplete="url" pattern="https?://.+" title="An http or https address" />
              <span class="hint">Saved as a bookmark of that page: its address, title, note and folders, not a copy of the page.</span>
            </label>
          </details>
          <div class="field note-field new-note-field" data-editing="" {...editorAttrs(null, null)}>
            <div class="md-mode-row">
              <NoteModeSwitch />
            </div>
            <textarea name="note" rows={14} class="md-source" placeholder="Write anything…" aria-label="Note text"></textarea>
            <NoteTools />
          </div>
          <div class="row">
            <FolderPicker folders={folders} selected={folderIds} />
            <span class="spacer"></span>
            <button type="submit" class="primary" data-note-save>{url ? 'Save bookmark' : 'Save note'}</button>
          </div>
        </form>
      </section>
    </Layout>
  );
}

// --- import from Evernote ----------------------------------------------------------------------

/** Importing .enex files: the files, where the notes go, then progress and the result (app.js). */
export function ImportPage({ user, folders }: { user: User; folders: Folder[] }) {
  return (
    <Layout title="Import from Evernote" user={user} nav="library">
      <section class="narrow import-page">
        <h1>Import from Evernote</h1>
        <p class="muted">In Evernote, select notes or a notebook, then Export as ENEX (.enex). Each file can hold many notes.</p>
        <noscript><p class="flash error">Importing needs JavaScript.</p></noscript>
        <form class="stack card" data-import>
          <label class="import-drop" data-import-drop>
            <Icon name="note" size={24} />
            <span class="import-drop-text" data-import-chosen>
              <b>Choose .enex files</b>
              <span class="hint">or drop them here</span>
            </span>
            <input type="file" name="files" accept=".enex,application/enex+xml,application/xml,text/xml" multiple required />
          </label>
          <fieldset class="import-where">
            <legend>Put the notes in</legend>
            <div class="import-option">
              <label class="check"><input type="radio" name="where" value="new" checked /> A new folder</label>
              <input name="name" class="import-name" placeholder="Named after the file" aria-label="New folder's name" maxlength={120} autocomplete="off" />
            </div>
            <div class="import-option">
              <label class="check"><input type="radio" name="where" value="existing" /> Folders I have</label>
              <FolderPicker folders={folders} selected={[]} />
            </div>
            <div class="import-option">
              <label class="check"><input type="radio" name="where" value="none" /> No folder</label>
            </div>
            <p class="hint">With several files, each gets a new folder named after it.</p>
          </fieldset>
          <p class="hint">
            Written notes keep their formatting, pictures and PDFs; web clips keep their saved page. Each note's
            Evernote tags become a last line of its text, so search finds them. Dates are kept.
          </p>
          <div class="row wrap">
            <span class="hint">Up to 500 MB a file. Importing the same notes twice makes copies.</span>
            <span class="spacer"></span>
            <button type="submit" class="primary">Import</button>
          </div>
        </form>
        <div class="import-results" data-import-results aria-live="polite"></div>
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
  mailIn: MailInView;
  error?: string;
  message?: string;
}) {
  return (
    <Layout title="Settings" user={props.user} nav="settings">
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

        <MailInSection view={props.mailIn} />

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
  /** Inside the database: empty space left by deleted clips, and the write-ahead log. */
  space: { empty: number; journal: number };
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
  logTail: string;
  newLink?: NewLink;
  error?: string;
  message?: string;
}) {
  const now = Math.floor(Date.now() / 1000);
  const usersTotal = props.users.reduce((sum, u) => sum + u.usage.total, 0);
  const snaffleTotal = usersTotal + props.accountsBytes;
  const largest = Math.max(1, ...props.users.map((u) => u.usage.total));
  const empty = props.users.reduce((sum, u) => sum + u.space.empty, 0);
  const databases = props.users.reduce((sum, u) => sum + u.usage.database, 0);
  return (
    <Layout title="Admin" user={props.user} nav="admin">
      <section class="admin">
        <h1>Admin</h1>
        <p class="hint">
          Snaffle server {VERSION}
          {' · '}
          <a href="https://github.com/sevanko90/snaffle" target="_blank" rel="noopener noreferrer">
            Snaffle on GitHub <Icon name="external" size={12} />
          </a>
        </p>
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
            <span class="stat-label">Empty database space</span>
            <span class="stat-value">{size(empty)}</span>
            <span class="hint">
              of {size(databases)} in databases, left by deleted clips{props.users.some((u) => u.space.journal) && `; journal ${size(props.users.reduce((sum, u) => sum + u.space.journal, 0))}`}
            </span>
            {empty > 0 && (
              <form method="post" action="/admin/compact">
                <button type="submit" class="small">Compact</button>
              </form>
            )}
          </div>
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
                    <td class="num">
                      {size(u.usage.database)}
                      {u.space.empty > 0 && (
                        <>
                          <br />
                          <span class="hint">{size(u.space.empty)} empty</span>
                        </>
                      )}
                    </td>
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
                        <details class="popover user-menu">
                          <summary class="button small">Manage</summary>
                          <div class="user-menu-body card stack">
                            <form method="post" action={`/admin/users/${u.id}/reset`}>
                              <button type="submit" class="small wide">Password reset link</button>
                            </form>
                            <form method="post" action={`/admin/users/${u.id}/${u.disabled ? 'enable' : 'disable'}`}>
                              <button type="submit" class="small wide">{u.disabled ? 'Enable account' : 'Disable account'}</button>
                            </form>
                            <form method="post" action={`/admin/users/${u.id}/delete`} class="stack">
                              <label class="confirm">
                                Type <strong>{u.username}</strong> to delete the account and all its data
                                <input name="confirm" autocomplete="off" required data-confirm-name={u.username} />
                              </label>
                              <button type="submit" class="danger small" disabled>Delete permanently</button>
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

        <h2>Server log</h2>
        <p class="hint">
          Startups, database updates, account changes and errors. Kept in the data folder as{' '}
          <code>logs/snaffle.log</code> (the newest 1 MB, plus 3 older files).
        </p>
        {props.logTail ? (
          <details class="log">
            <summary>Last 100 lines</summary>
            <pre>{props.logTail}</pre>
          </details>
        ) : (
          <p class="muted">Nothing logged yet.</p>
        )}
        <p>
          <a class="button" href="/admin/log">Download log</a>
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
