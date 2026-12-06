import { raw } from 'hono/html';
import type { Folder } from '../store/folders.ts';
import { DEFAULT_ICON, svg, FOLDER_COLORS, FOLDER_ICONS, UI_ICONS } from '../shared/icons.ts';
import type { ItemSummary } from '../store/items.ts';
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

/** A folder's coloured tile with its icon. size: '' (26px, lists), 'md' (24), 'sm' (18, chips), 'lg' (36). */
export function Tile({ folder, size = '' }: { folder: Look; size?: '' | 'sm' | 'md' | 'lg' }) {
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
      {folder.name}
    </a>
  );
}

/**
 * Pressing Enter in a field submits a form with its first submit button. Put this first in any
 * form whose buttons include Delete before Save, so Enter saves. Invisible and skipped by Tab.
 */
export function DefaultSubmit() {
  return <button type="submit" class="default-submit" tabindex={-1} aria-hidden="true">Save</button>;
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
            <label title={name.replace(/-/g, ' ')} data-icon-name={name}>
              <input type="radio" name="icon" value={name} checked={name === icon} aria-label={name.replace(/-/g, ' ')} />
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

export function ItemRow({ item, folders }: { item: ItemSummary; folders: Folder[] }) {
  const host = hostname(item.url);
  // Summaries carry the first 400 characters of the note.
  const preview = item.snippet
    ? richText(item.snippet)
    : item.note
      ? richText(item.note, { truncated: item.note.length >= 400 })
      : item.excerpt
        ? richText(item.excerpt)
        : '';
  return (
    <li class="item" id={`item-${item.id}`}>
      <div class="item-main">
        <a class="item-title" href={`/items/${item.id}`}>
          {item.title || 'Untitled'}
        </a>
        <div class="item-meta">
          {host ? (
            <a class="site-link" href={item.url!} target="_blank" rel="noopener noreferrer">
              <SiteIcon item={item} host={host} />
              {host}
            </a>
          ) : (
            <span>{item.kind === 'note' ? 'Note' : ''}</span>
          )}
          <span aria-hidden="true">·</span>
          <span>{formatDate(item.created_at)}</span>
          {item.folder_id && item.folder_name && (
            <FolderChip folder={{ id: item.folder_id, name: item.folder_name, color: item.folder_color, icon: item.folder_icon }} />
          )}
        </div>
        {preview && <p class="item-preview">{preview}</p>}
      </div>
      <div class="item-actions">
        <FolderSelect
          folders={folders}
          selected={item.folder_id}
          label="Move to folder"
          attrs={{
            'hx-post': `/items/${item.id}/move`,
            'hx-trigger': 'change',
            'hx-target': `#item-${item.id}`,
            'hx-swap': 'outerHTML',
          }}
        />
        <button
          type="button"
          class="danger small"
          hx-post={`/items/${item.id}/delete`}
          hx-confirm={`Delete "${item.title || 'this item'}"? This can't be undone.`}
          hx-target={`#item-${item.id}`}
          hx-swap="outerHTML"
        >
          Delete
        </button>
      </div>
    </li>
  );
}

/** Rows plus a "Load more" row that replaces itself with the next page. */
export function ItemRows(props: { items: ItemSummary[]; folders: Folder[]; hasMore: boolean; nextUrl: string }) {
  return (
    <>
      {props.items.map((item) => <ItemRow item={item} folders={props.folders} />)}
      {props.hasMore && (
        <li class="more">
          <button type="button" hx-get={props.nextUrl} hx-target="closest li" hx-swap="outerHTML">
            Load more
          </button>
        </li>
      )}
    </>
  );
}
