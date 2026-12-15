import type { User } from '../auth/users.ts';
import type { StorageRow, StorageSort } from '../store/storage.ts';
import { Icon, Pager, SiteIcon } from './components.tsx';
import { Flash, Layout } from './layout.tsx';
import { formatBytes, formatDate, hostname } from './util.ts';

// Storage (/storage): the user's clips and notes by what deleting each would give back, or
// oldest first, to find what to clear out. See docs/architecture/website.md.

/** Sizes here are never blank: a bookmark with no files frees nothing, not "". */
export const sizeLabel = (n: number) => (n > 0 ? formatBytes(n) : '0 KB');

function StorageItem({ row }: { row: StorageRow }) {
  const isNote = row.kind === 'note';
  const host = hostname(row.url);
  const title = row.title || 'Untitled';
  return (
    <li class="item">
      <input type="checkbox" class="item-check" name="ids" value={String(row.id)} form="bulk" aria-label={`Select “${title}”`} />
      <span class="storage-title">
        {isNote ? (
          <span class="site-icon note-icon" aria-hidden="true">
            <Icon name="note" size={12} />
          </span>
        ) : (
          <SiteIcon item={row} host={host} />
        )}
        <a class="item-title" href={`/items/${row.id}`} title={title}>{title}</a>
      </span>
      <span class="storage-meta">
        <span class="storage-site">{isNote ? 'Note' : host}</span>
        <time class="item-date" datetime={new Date(row.created_at * 1000).toISOString()}>{formatDate(row.created_at)}</time>
      </span>
      <span class="num storage-frees">{sizeLabel(row.frees)}</span>
      <span class="num storage-size" title="Everything it uses, files shared with other items too">{sizeLabel(row.size)}</span>
    </li>
  );
}

export function StoragePage(props: {
  user: User;
  rows: StorageRow[];
  total: number;
  count: number;
  sort: StorageSort;
  page: number;
  pageSize: number;
  href: (sort: StorageSort, page: number) => string;
  message?: string;
}) {
  const { sort } = props;
  const sortLink = (s: StorageSort, label: string) => (
    <a href={props.href(s, 1)} aria-current={sort === s ? 'true' : undefined}>{label}</a>
  );
  const back = props.href(sort, props.page);
  return (
    <Layout title="Storage" user={props.user} nav="storage">
      <section class="storage">
        <div class="storage-head">
          <div>
            <h1>Storage</h1>
            <p>
              <strong>{sizeLabel(props.total)}</strong> used by {props.count} {props.count === 1 ? 'clip or note' : 'clips and notes'}
            </p>
          </div>
          <span class="view-switch" role="group" aria-label="Sort">
            {sortLink('largest', 'Largest first')}
            {sortLink('oldest', 'Oldest first')}
          </span>
        </div>
        <Flash message={props.message} />
        <p class="hint">
          Pictures, fonts and styles the same site uses are stored once and shared between clips. <strong>Frees</strong> counts
          only what an item doesn't share, so it's what deleting it gives back.
        </p>
        <div class="item-list storage-list">
          <div class="items-head">
            <input type="checkbox" class="select-page" aria-label="Select everything on this page" />
            <span>Title</span>
            <span class="col-site">Site</span>
            <span class="col-date">Saved{sort === 'oldest' ? ' ↑' : ''}</span>
            <span class="num">Frees{sort === 'largest' ? ' ↓' : ''}</span>
            <span class="num col-size">Size</span>
          </div>
          <ul class="items">
            {props.rows.map((row) => (
              <StorageItem row={row} />
            ))}
            {props.rows.length === 0 && <li class="empty">Nothing saved yet.</li>}
          </ul>
          {props.count > 0 && <Pager page={props.page} pageSize={props.pageSize} total={props.count} href={(p) => props.href(sort, p)} />}
        </div>
        {/* The library's selection bar with only Delete; app.js adds what the ticked items free (data-frees). */}
        <form id="bulk" class="selection-bar" method="post" action="/items/bulk" data-frees hidden>
          <input type="hidden" name="back" value={back} />
          <strong class="selection-count" aria-live="polite">0 selected</strong>
          <span class="selection-frees" aria-live="polite"></span>
          <button type="submit" name="action" value="delete" class="bar-delete" data-confirm="Delete the selected clips and notes? This can't be undone.">
            <Icon name="trash" size={15} />
            Delete
          </button>
          <button type="button" class="bar-clear" aria-label="Clear selection" data-clear-selection>
            <Icon name="x" />
          </button>
        </form>
      </section>
    </Layout>
  );
}
