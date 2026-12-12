import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import type { Folder } from '../store/folders.ts';
import { DEFAULT_ICON, folderIconLabel, svg, FOLDER_COLORS, FOLDER_ICONS, UI_ICONS, type FolderIcon } from '../shared/icons.ts';
import { HIGHLIGHT_START, type FolderRef, type ItemSummary } from '../store/items.ts';
import { noteText } from './markdown.ts';
import { formatDate, hostname, richText } from './util.ts';

/** Every icon as an SVG symbol, so app.js can draw them (<svg><use href="#i-name"/></svg>). */
export function IconSprite() {
  const all = { ...FOLDER_ICONS, ...UI_ICONS } as Record<string, string>;
  const symbols = Object.entries(all)
    .map(([name, body]) => `<symbol id="i-${name}" viewBox="0 0 24 24">${body}</symbol>`)
    .join('');
  return raw(`<svg xmlns="http://www.w3.org/2000/svg" style="display:none">${symbols}</svg>`);
}

// --- icons, the logo and folder tiles ----------------------------------------------------------

export function Icon({ name, size = 16, stroke = 2 }: { name: string; size?: number; stroke?: number }) {
  return raw(svg(name, size, stroke));
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span class="logo" aria-hidden="true" style={`width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.22)}px`}>
      <Icon name="logo" size={size} stroke={2.2} />
    </span>
  );
}

type Look = { color?: string | null; icon?: string | null };

/** A folder's coloured tile with its icon. size: '' (26px, lists), 'md' (24), 'sm' (18, chips), 'lg' (36), 'xl' (44, headings). */
export function Tile({ folder, size = '' }: { folder: Look; size?: '' | 'sm' | 'md' | 'lg' | 'xl' }) {
  return (
    <span class={`tile ${size}`.trim()} data-color={folder.color ?? 'grey'} aria-hidden="true">
      <Icon name={folder.icon ?? DEFAULT_ICON} />
    </span>
  );
}

export function FolderChip({ folder, href }: { folder: { id: number; name: string } & Look; href?: string }) {
  return (
    <a class="folder-chip" href={href ?? `/?folder=${folder.id}`}>
      <Tile folder={folder} size="sm" />
      <span>{folder.name}</span>
    </a>
  );
}

/**
 * Pressing Enter in a field submits a form with its first submit button. Put this first in any
 * form whose buttons include Delete before Save, so Enter saves. Invisible and skipped by Tab.
 */
export function DefaultSubmit({ form }: { form?: string } = {}) {
  return <button type="submit" form={form} class="default-submit" tabindex={-1} aria-hidden="true">Save</button>;
}

// --- site icons ------------------------------------------------------------------------------

/** A clip's site icon, archived when it was clipped; the site's first letter if there's none. */
export function SiteIcon({ item, host }: { item: { id: number; icon_asset: string | null }; host: string | null }) {
  if (item.icon_asset) return <img class="site-icon" src={`/items/${item.id}/icon`} alt="" width={16} height={16} loading="lazy" />;
  return <span class="site-icon letter" aria-hidden="true">{(host ?? '?').charAt(0).toUpperCase()}</span>;
}

// --- folder dropdown ----------------------------------------------------------------------------

/**
 * A folder dropdown. Without JavaScript it's a plain select; app.js turns it into a button that
 * opens a list with each folder's tile (the select stays, hidden, and keeps the value).
 */
export function FolderSelect(props: {
  folders: Folder[];
  selected: number | null | undefined;
  name?: string;
  attrs?: Record<string, string>;
  label?: string;
}) {
  return (
    <div class="folder-select" data-folder-select>
      <select name={props.name ?? 'folder'} aria-label={props.label ?? 'Folder'} {...(props.attrs ?? {})}>
        <option value="" selected={props.selected == null} data-icon="inbox" data-color="">
          No folder
        </option>
        {props.folders.map((t) => (
          <option value={String(t.id)} selected={props.selected === t.id} data-icon={t.icon} data-color={t.color}>
            {t.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Choosing an item's folders: "Choose folders" opens a list of every folder with a tick box;
 * the chosen ones show as chips after it. Without JavaScript it's a disclosure of tick boxes
 * (named "folders"); app.js makes clicking a folder's name tick it and close the list, keeps the
 * chips in step, and lets × take a folder off. `up`: the list opens upwards (the popup's way).
 * `saveOnClose`: the form is submitted when the list closes with a change (the clip page).
 */
export function FolderPicker(props: { folders: Folder[]; selected: readonly number[]; saveOnClose?: boolean }) {
  const chosen = props.folders.filter((f) => props.selected.includes(f.id));
  return (
    <div class="folder-picker" data-folder-picker={props.saveOnClose ? 'save' : ''}>
      <input type="hidden" name="folders_sent" value="1" />
      <details class="popover fp">
        <summary class="fp-button">
          <Icon name="folder" size={14} />
          Choose folders
          <Icon name="chevron-down" size={14} />
        </summary>
        <div class="fp-list" role="group" aria-label="Folders">
          {props.folders.map((f) => (
            <label class="fp-option">
              <input
                type="checkbox"
                name="folders"
                value={String(f.id)}
                checked={props.selected.includes(f.id)}
                data-name={f.name}
                data-color={f.color}
                data-icon={f.icon}
              />
              <span class="fp-name" title="Choose this folder and close the list">
                <Tile folder={f} size="md" />
                <span>{f.name}</span>
              </span>
            </label>
          ))}
          <label class="fp-new">
            <Icon name="plus" />
            <input name="new_folder" placeholder="New folder…" aria-label="New folder: type a name, then Enter" autocomplete="off" />
          </label>
        </div>
      </details>
      <span class="fp-chips">
        {chosen.length ? chosen.map((f) => <PickedChip folder={f} />) : <span class="muted fp-none">No folder</span>}
      </span>
    </div>
  );
}

function PickedChip({ folder }: { folder: FolderRef }) {
  return (
    <span class="folder-chip picked" data-folder={String(folder.id)}>
      <Tile folder={folder} size="sm" />
      <span>{folder.name}</span>
      <button type="button" class="chip-x" aria-label={`Take out of ${folder.name}`} title="Take out of this folder">
        <Icon name="x" size={12} stroke={2.5} />
      </button>
    </span>
  );
}

/** A row's folders: the first, then the second and "+N" (hover for the rest) on the next line. */
export function RowFolders({ folders }: { folders: FolderRef[] }) {
  if (!folders.length) return <span class="muted">No folder</span>;
  const rest = folders.slice(2);
  return (
    <>
      <FolderChip folder={folders[0]!} />
      {folders[1] && <span class="row-break" aria-hidden="true"></span>}
      {folders[1] && <FolderChip folder={folders[1]} />}
      {rest.length > 0 && (
        <span class="more-folders" title={rest.map((f) => f.name).join(', ')}>
          +{rest.length}
          <span class="visually-hidden"> more: {rest.map((f) => f.name).join(', ')}</span>
        </span>
      )}
    </>
  );
}

/** Colour swatches and an icon grid, as radio buttons named "color" and "icon". */
export function LookPicker({ color, icon, idPrefix }: { color: string; icon: string; idPrefix: string }) {
  return (
    <div class="look-picker">
      <fieldset>
        <legend>Colour</legend>
        <div class="swatches">
          {(Object.keys(FOLDER_COLORS) as string[]).map((c) => (
            <label title={c[0]!.toUpperCase() + c.slice(1)}>
              <input type="radio" name="color" value={c} checked={c === color} aria-label={c} />
              <span class="tile" data-color={c}></span>
            </label>
          ))}
        </div>
      </fieldset>
      <input type="search" class="icon-search" placeholder="Search icons…" aria-label="Search icons" data-icon-search={idPrefix} />
      <fieldset>
        <legend>Icon</legend>
        <div class="icon-grid" id={`${idPrefix}-icons`}>
          {(Object.keys(FOLDER_ICONS) as string[]).map((name) => (
            <label title={folderIconLabel(name as FolderIcon)} data-icon-name={`${name} ${folderIconLabel(name as FolderIcon)}`}>
              <input type="radio" name="icon" value={name} checked={name === icon} aria-label={folderIconLabel(name as FolderIcon)} />
              <span>
                <Icon name={name} size={18} />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/**
 * What a row shows of a note: its first two lines (line breaks kept), as much as fits in about
 * two lines of the list, and roughly how many words are left out.
 */
const LINE = 85; // characters in a line of the list, roughly
function notePreview(note: string, words: number): { text: string; more: number } {
  const lines = note.replace(/\r/g, '').split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out: string[] = [];
  let used = 0;
  let cut = false;
  for (const line of lines) {
    if (out.length === 2) break;
    const room = 2 * LINE - used;
    if (room < 12) break;
    if (line.length > room) {
      out.push(line.slice(0, room).replace(/\s+\S*$/, '') + '…');
      cut = true;
      break;
    }
    out.push(line);
    used += Math.max(line.length, LINE);
  }
  const text = out.join('\n');
  const shown = text.split(/\s+/).filter(Boolean).length;
  const left = cut || out.length < lines.length ? Math.max(1, words - shown) : 0;
  return { text, more: left };
}

/**
 * A search snippet as one run of text, starting shortly before the first match. Rows show two
 * lines of it, so with the page's own line breaks kept (lists, headings) the match could fall on
 * a hidden third line; line breaks become " · " instead (a space after a full stop).
 */
export function searchSnippet(snippet: string): string {
  let text = snippet
    .replace(/([.!?:;,])?\s*\n\s*/g, (_, stop: string | undefined) => (stop ? `${stop} ` : ' · '))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/(^…?)\s*·\s*/, '$1')
    .replace(/\s*·\s*(…?$)/, '$1');
  const lead = 40; // characters kept before the first match
  const first = text.indexOf(HIGHLIGHT_START);
  if (first > lead + 20) {
    const space = text.indexOf(' ', first - lead);
    const from = space >= 0 && space < first ? space + 1 : first;
    text = '…' + text.slice(from).replace(/^·\s*/, '');
  }
  return text;
}

/**
 * One clip or note in the library: a tick box (for the selection bar), the title with its site
 * icon, the site (or "Note you wrote") underneath, then the search match or the user's note.
 * Folder and date sit in their own columns.
 */
export function ItemRow({ item }: { item: ItemSummary }) {
  const host = hostname(item.url);
  const isNote = item.kind === 'note';
  const title = item.title || 'Untitled';
  let preview: Child = null;
  if (item.snippet) {
    preview = (
      <p class="item-preview">
        <span class="text">{richText(searchSnippet(item.snippet))}</span>
      </p>
    );
  } else if (item.note) {
    const { text, more } = notePreview(noteText(item.note), item.note_words);
    preview = (
      <p class={isNote ? 'item-preview' : 'item-preview item-note'}>
        <span class="text">{richText(text, { truncated: more > 0 })}</span>
        {more > 0 && (
          <a class="more-words" href={`/items/${item.id}`}>
            +{more} more {more === 1 ? 'word' : 'words'}
          </a>
        )}
      </p>
    );
  } else if (item.excerpt) {
    // No note: the start of the clip.
    preview = (
      <p class="item-preview item-excerpt">
        <span class="text">{richText(item.excerpt)}</span>
      </p>
    );
  }
  return (
    <li class="item" id={`item-${item.id}`} data-folders={item.folders.map((f) => f.id).join(' ')}>
      <input type="checkbox" class="item-check" name="ids" value={String(item.id)} form="bulk" aria-label={`Select “${title}”`} />
      <div class="item-main">
        <div class="item-head">
          {isNote ? (
            <span class="site-icon note-icon" aria-hidden="true">
              <Icon name="note" size={12} />
            </span>
          ) : (
            <SiteIcon item={item} host={host} />
          )}
          <a class="item-title" href={`/items/${item.id}`} title={title}>
            {title}
          </a>
        </div>
        <div class="item-site">
          {isNote ? (
            'Note you wrote'
          ) : host ? (
            <>
              <a href={item.url!} target="_blank" rel="noopener noreferrer" title={`Open ${host} (the original page)`}>
                <span>{host}</span>
                <Icon name="external" size={12} />
              </a>
              {item.bookmark ? <span class="badge muted-badge item-kind" title="Only the address was saved, not the page">Bookmark</span> : null}
            </>
          ) : null}
        </div>
        {preview}
        {item.hero_asset && <img class="item-hero" src={`/items/${item.id}/hero`} alt="" width={64} height={64} loading="lazy" />}
      </div>
      <div class="item-folder">
        <RowFolders folders={item.folders} />
      </div>
      <time class="item-date" datetime={new Date(item.created_at * 1000).toISOString()}>
        {formatDate(item.created_at)}
      </time>
    </li>
  );
}

/** The list: column headings (with a box that ticks the whole page), then the rows. */
/** The list, with the pager (children) as its footer. */
export function ItemList({ items, children }: { items: ItemSummary[]; children?: Child }) {
  return (
    <div class="item-list">
      <div class="items-head">
        <input type="checkbox" class="select-page" aria-label="Select everything on this page" />
        <span>Title</span>
        <span class="col-folder">Folders</span>
        <span class="col-date">Saved</span>
      </div>
      <ul class="items">
        {items.map((item) => (
          <ItemRow item={item} />
        ))}
      </ul>
      {children}
    </div>
  );
}

/** Which page numbers to show: the first, the last, and two either side of the current one. */
function pageNumbers(page: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 2) out.push(p);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

/** "Showing 21–40 of 248 · page 2 of 13", with Previous, page numbers and Next. */
export function Pager(props: { page: number; pageSize: number; total: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
  const { page } = props;
  const first = (page - 1) * props.pageSize + 1;
  const last = Math.min(props.total, page * props.pageSize);
  return (
    <nav class="pager" aria-label="Pages">
      <span class="pager-count">
        Showing <strong>{first}–{last}</strong> of {props.total}
        {pages > 1 && <> · page {page} of {pages}</>}
      </span>
      {pages > 1 && (
        <span class="pager-links">
          {page > 1 ? (
            <a class="pager-step" href={props.href(page - 1)} rel="prev">
              <Icon name="chevron-left" />
              <span>Previous</span>
            </a>
          ) : (
            <span class="pager-step" aria-disabled="true">
              <Icon name="chevron-left" />
              <span>Previous</span>
            </span>
          )}
          {pageNumbers(page, pages).map((p) =>
            p === null ? (
              <span class="pager-gap">…</span>
            ) : p === page ? (
              <span class="pager-num current" aria-current="page">{p}</span>
            ) : (
              <a class="pager-num" href={props.href(p)}>{p}</a>
            ),
          )}
          <span class="pager-mobile">Page <strong>{page}</strong> of {pages}</span>
          {page < pages ? (
            <a class="pager-step" href={props.href(page + 1)} rel="next">
              <span>Next</span>
              <Icon name="chevron-right" />
            </a>
          ) : (
            <span class="pager-step" aria-disabled="true">
              <span>Next</span>
              <Icon name="chevron-right" />
            </span>
          )}
        </span>
      )}
    </nav>
  );
}

/**
 * The bar that floats at the bottom of the library while clips are ticked: add them to a folder,
 * take them out of one, or delete them. The tick boxes belong to its form (form="bulk"); app.js
 * shows and hides it, and limits "Remove from folder" to the folders the ticked items are in.
 */
export function SelectionBar({ folders, back }: { folders: Folder[]; back: string }) {
  return (
    <form id="bulk" class="selection-bar" method="post" action="/items/bulk" hidden>
      <input type="hidden" name="back" value={back} />
      <strong class="selection-count" aria-live="polite">0 selected</strong>
      <span class="divider" aria-hidden="true"></span>
      <div class="folder-select" data-folder-select="menu" data-menu-icon="folder-plus">
        <select name="add_folder" aria-label="Add to folder">
          {folders.map((t) => (
            <option value={String(t.id)} data-icon={t.icon} data-color={t.color}>{t.name}</option>
          ))}
          <option value="new" data-icon="plus" data-color="" data-new="1">New folder…</option>
        </select>
      </div>
      {/* "New folder…": a name, then Enter adds the ticked items to a new folder (app.js). */}
      <input name="new_folder" class="bar-new-folder" placeholder="New folder name" aria-label="New folder name, then Enter" autocomplete="off" hidden />
      <button type="submit" name="action" value="add" class="add-submit">Add</button>
      <div class="folder-select remove-menu" data-folder-select="menu" data-menu-icon="folder-minus">
        <select name="remove_folder" aria-label="Remove from folder">
          {folders.map((t) => (
            <option value={String(t.id)} data-icon={t.icon} data-color={t.color}>{t.name}</option>
          ))}
        </select>
      </div>
      <button type="submit" name="action" value="remove" class="remove-submit">Remove</button>
      <button type="submit" name="action" value="delete" class="bar-delete" data-confirm="Delete the selected clips and notes? This can't be undone.">
        <Icon name="trash" size={15} />
        Delete
      </button>
      <button type="button" class="bar-clear" aria-label="Clear selection" data-clear-selection>
        <Icon name="x" />
      </button>
    </form>
  );
}
