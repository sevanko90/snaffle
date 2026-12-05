import type { Theme } from '../store/themes.ts';
import type { ItemSummary } from '../store/items.ts';
import { formatDate, highlighted, hostname } from './util.ts';

export function ThemeSelect(props: {
  themes: Theme[];
  selected: number | null | undefined;
  name?: string;
  attrs?: Record<string, string>;
  label?: string;
}) {
  return (
    <select name={props.name ?? 'theme'} aria-label={props.label ?? 'Theme'} {...(props.attrs ?? {})}>
      <option value="" selected={props.selected == null}>No theme</option>
      {props.themes.map((t) => (
        <option value={String(t.id)} selected={props.selected === t.id}>{t.name}</option>
      ))}
    </select>
  );
}

export function ItemRow({ item, themes }: { item: ItemSummary; themes: Theme[] }) {
  const host = hostname(item.url);
  const preview = item.snippet ? highlighted(item.snippet) : item.note || item.excerpt || '';
  return (
    <li class="item" id={`item-${item.id}`}>
      <div class="item-main">
        <a class="item-title" href={`/items/${item.id}`}>
          <span class={`kind kind-${item.kind}`} title={item.kind === 'clip' ? 'Web clip' : 'Note'}>
            {item.kind === 'clip' ? '◫' : '✎'}
          </span>
          {item.title || 'Untitled'}
        </a>
        <div class="item-meta">
          {host && <a href={item.url!} target="_blank" rel="noopener noreferrer">{host}</a>}
          <span>{formatDate(item.created_at)}</span>
          {item.theme_name && <a class="theme-chip" href={`/?theme=${item.theme_id}`}>{item.theme_name}</a>}
        </div>
        {preview && <p class="item-preview">{preview}</p>}
      </div>
      <div class="item-actions">
        <ThemeSelect
          themes={themes}
          selected={item.theme_id}
          label="Move to theme"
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
export function ItemRows(props: { items: ItemSummary[]; themes: Theme[]; hasMore: boolean; nextUrl: string }) {
  return (
    <>
      {props.items.map((item) => <ItemRow item={item} themes={props.themes} />)}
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
