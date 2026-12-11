import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import type { Env } from '../auth/middleware.ts';
import { allowRequest } from '../auth/throttle.ts';
import { getUser } from '../auth/users.ts';
import { config } from '../config.ts';
import { noteFiles } from '../store/assets.ts';
import { folderDeleteStats, getFolder } from '../store/folders.ts';
import { getItem, noteAssetIds } from '../store/items.ts';
import { readPage } from '../store/pages.ts';
import {
  createShare,
  findShareLink,
  getShare,
  listShares,
  liveShareByLink,
  liveShareOf,
  revokeShare,
  shareAsset,
  shareItem,
  shareItems,
  touchShare,
  type Share,
} from '../store/shares.ts';
import { runAs } from '../userdata.ts';
import { ShareEndedPage, ShareFormPage, SharePage, SharesPage } from '../views/share.tsx';
import { savedPagePolicy, sendFile, sendPicture } from './files.ts';
import { form, parseId, safeNext } from './helpers.ts';

/**
 * A share link's pages and files, mounted before the login check: whoever has the link needs no
 * account. Every request finds the live share again (so stopping a share cuts off its files at
 * once), then runs as its owner, reading only through store/shares.ts's viewer functions.
 */
export const shareRoutes = new Hono<Env>();

/** The owner's side: make, list and stop shares. Mounted after the login check. */
export const shareAdminRoutes = new Hono<Env>();

const clientIp = (c: Context) => {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
};

// Share routes are throttled per address: a page view loads a saved page and its files (often
// a hundred or more), so the limit is generous; it's there to stop scraping and hammering.
const SHARE_REQUESTS = 3000;
const SHARE_WINDOW_MS = 10 * 60 * 1000;

const ended = (c: Context) => c.html(<ShareEndedPage />, 404);

/** Finds the share for the link in the address and runs `fn` as its owner; "ended" otherwise. */
function withShare(c: Context, fn: (share: Share, owner: { id: number; username: string }) => Response | Promise<Response>, page = false) {
  if (!config.sharing) return page ? ended(c) : c.notFound();
  if (!allowRequest(`share:${clientIp(c)}`, SHARE_REQUESTS, SHARE_WINDOW_MS)) return c.text('Too many requests. Wait a few minutes.', 429);
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cache-Control', 'private, no-store');
  const token = c.req.param('token') ?? '';
  const link = findShareLink(token);
  const owner = link ? getUser(link.userId) : undefined;
  if (!link || !owner || owner.disabled) return page ? ended(c) : c.notFound();
  return runAs(owner.id, () => {
    const share = liveShareByLink(link, token);
    if (!share) return page ? ended(c) : c.notFound();
    return fn(share, owner);
  });
}

shareRoutes.get('/s/:token', (c) =>
  withShare(
    c,
    (share, owner) => {
      touchShare(share);
      const items = shareItems(share);
      const asked = parseId(c.req.query('item'));
      const open = asked ? shareItem(share, asked) : items[0] ? shareItem(share, items[0].id) : undefined;
      const files = open
        ? open.kind === 'note'
          ? noteFiles(noteAssetIds(open.note))
          : open.pdf_asset
            ? noteFiles([open.pdf_asset])
            : undefined
        : undefined;
      return c.html(
        <SharePage
          token={c.req.param('token')}
          share={share}
          owner={owner.username}
          folderName={share.folder_id ? (getFolder(share.folder_id)?.name ?? null) : null}
          items={items}
          open={open}
          chosen={!!asked && !!open}
          files={files}
          view={c.req.query('view')}
          pdf={c.req.query('pdf')}
        />,
      );
    },
    true,
  ),
);

/** A shared clip's saved page: sandboxed exactly as the owner's, its files through the share. */
shareRoutes.get('/s/:token/items/:id/page', (c) =>
  withShare(c, (share) => {
    const item = shareItem(share, parseId(c.req.param('id')) ?? 0);
    const html = item?.page_file ? readPage(item.page_file) : null;
    if (!item || !html) return c.notFound();
    c.header('Content-Security-Policy', savedPagePolicy());
    c.header('X-Content-Type-Options', 'nosniff');
    return c.html(html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}<base target="_blank">`));
  }),
);

/** A shared item's files: a clip's archived files, the files a note's saved text names. */
shareRoutes.get('/s/:token/items/:id/asset/:assetId', (c) =>
  withShare(c, (share) => {
    const asset = shareAsset(share, parseId(c.req.param('id')) ?? 0, c.req.param('assetId'));
    if (!asset) return c.notFound();
    const res = sendFile(c, asset, { signed: false });
    // Shares can be stopped: don't let a browser keep files for a year.
    c.header('Cache-Control', 'private, max-age=3600');
    return res;
  }),
);

for (const [path, column] of [['icon', 'icon_asset'], ['hero', 'hero_asset']] as const) {
  shareRoutes.get(`/s/:token/items/:id/${path}`, (c) =>
    withShare(c, (share) => {
      const item = shareItem(share, parseId(c.req.param('id')) ?? 0);
      const id = item?.[column];
      return sendPicture(c, id ? shareAsset(share, item.id, id) : null, 'private, max-age=3600');
    }),
  );
}

// --- the owner's side ------------------------------------------------------------------------

shareAdminRoutes.use('/shares/*', async (c, next) => (config.sharing ? next() : c.notFound()));
shareAdminRoutes.use('/shares', async (c, next) => (config.sharing ? next() : c.notFound()));

shareAdminRoutes.get('/shares', (c) =>
  c.html(<SharesPage user={c.var.user} shares={listShares()} origin={config.origin} message={c.req.query('done') ? 'Done.' : undefined} />),
);

/** What's being shared, from ?folder= or ?item= (a form's folder or item field). */
function target(q: { folder?: string; item?: string }) {
  const folderId = parseId(q.folder);
  if (folderId) {
    const folder = getFolder(folderId);
    if (!folder) return null;
    const live = liveShareOf({ folderId });
    return { kind: 'folder' as const, id: folder.id, name: folder.name, items: folderDeleteStats(folder.id).items, live, back: `/?folder=${folder.id}` };
  }
  const itemId = parseId(q.item);
  const item = itemId ? getItem(itemId) : undefined;
  if (!item) return null;
  return { kind: item.kind, id: item.id, name: item.title, items: 1, live: liveShareOf({ itemId: item.id }), back: `/items/${item.id}` };
}

shareAdminRoutes.get('/shares/new', (c) => {
  const t = target(c.req.query());
  if (!t) return c.notFound();
  return c.html(<ShareFormPage user={c.var.user} target={t} live={t.live} origin={config.origin} back={t.back} message={c.req.query('made') ? 'Link created.' : undefined} />);
});

shareAdminRoutes.post('/shares', async (c) => {
  const f = await form(c);
  const t = target(f);
  if (!t) return c.notFound();
  const days = Number(f.expires);
  const expiresAt = [1, 7, 30].includes(days) ? Math.floor(Date.now() / 1000) + days * 86400 : null;
  createShare(t.kind === 'folder' ? { folderId: t.id } : { itemId: t.id }, { title: f.title, message: f.message, expiresAt });
  return c.redirect(`/shares/new?${t.kind === 'folder' ? 'folder' : 'item'}=${t.id}&made=1`);
});

shareAdminRoutes.post('/shares/:id/revoke', async (c) => {
  const id = parseId(c.req.param('id'));
  if (id && getShare(id)) revokeShare(id);
  const back = (await form(c)).back;
  return c.redirect(back ? safeNext(back) : '/shares?done=1');
});
