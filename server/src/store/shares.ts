import { newToken, sha256 } from '../auth/users.ts';
import { db as accounts } from '../db.ts';
import { current, tx, udb } from '../userdata.ts';
import { readAsset } from './assets.ts';
import { noteAssetIds, type Item } from './items.ts';

// Shares: a folder or one clip or note, by link. A share lives in its owner's database; users.db's
// share_links finds whose database a link belongs to (by its token's hash).
//
// Viewing a share runs as its owner (runAs), who can see the whole library. So the share routes
// never call the general store functions with values from the request: they go through the
// viewer functions at the bottom of this file, which check that the item is in the share and
// return only what a share shows (never a clip's own note).

export type Share = {
  id: number;
  folder_id: number | null;
  item_id: number | null;
  token: string;
  title: string;
  message: string;
  allow_comments: number;
  created_at: number;
  expires_at: number | null;
  revoked_at: number | null;
  last_opened_at: number | null;
  comments_seen_at: number | null;
};

export type ShareTarget = { folderId: number } | { itemId: number };

/** SQL for "this share is live": not revoked, not expired. */
const LIVE = `revoked_at IS NULL AND (expires_at IS NULL OR expires_at > unixepoch())`;

export const isLive = (s: Share, now = Date.now() / 1000) => s.revoked_at == null && (s.expires_at == null || s.expires_at > now);

/** Longest title and message a share takes. */
export const SHARE_TITLE_MAX = 120;
export const SHARE_MESSAGE_MAX = 1000;

// --- the owner's side (runs as the signed-in owner) ----------------------------------------------

/** The live share of a folder or item, if it has one (there's at most one). */
export function liveShareOf(target: ShareTarget): Share | undefined {
  const [col, id] = 'folderId' in target ? ['folder_id', target.folderId] : ['item_id', target.itemId];
  return udb().prepare(`SELECT * FROM shares WHERE ${col} = ? AND ${LIVE} ORDER BY id DESC LIMIT 1`).get(id) as Share | undefined;
}

export function getShare(id: number): Share | undefined {
  return udb().prepare('SELECT * FROM shares WHERE id = ?').get(id) as Share | undefined;
}

/**
 * Shares a folder or item: returns its live share if it has one, else a new one with a new link.
 * Throws if the folder or item doesn't exist.
 */
export function createShare(target: ShareTarget, opts: { title?: string; message?: string; expiresAt?: number | null } = {}): Share {
  const existing = liveShareOf(target);
  if (existing) return existing;
  const folderId = 'folderId' in target ? target.folderId : null;
  const itemId = 'itemId' in target ? target.itemId : null;
  const exists = folderId
    ? udb().prepare('SELECT 1 FROM folders WHERE id = ?').get(folderId)
    : udb().prepare('SELECT 1 FROM items WHERE id = ?').get(itemId);
  if (!exists) throw new Error('Nothing to share');
  const token = newToken();
  const { userId } = current();
  const id = tx(() => {
    const { lastInsertRowid } = udb()
      .prepare('INSERT INTO shares (folder_id, item_id, token, title, message, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        folderId,
        itemId,
        token,
        (opts.title ?? '').replace(/\s+/g, ' ').trim().slice(0, SHARE_TITLE_MAX),
        (opts.message ?? '').trim().slice(0, SHARE_MESSAGE_MAX),
        opts.expiresAt ?? null,
      );
    const shareId = Number(lastInsertRowid);
    // In the user's transaction: if this fails, the share isn't made either.
    accounts.prepare('INSERT INTO share_links (token_hash, user_id, share_id) VALUES (?, ?, ?)').run(sha256(token), userId, shareId);
    return shareId;
  });
  return getShare(id)!;
}

/** Ends a share for good: its link stops working at once. Sharing again makes a new link. */
export function revokeShare(id: number) {
  const share = getShare(id);
  if (!share) return;
  udb().prepare('UPDATE shares SET revoked_at = unixepoch() WHERE id = ? AND revoked_at IS NULL').run(id);
  accounts.prepare('DELETE FROM share_links WHERE user_id = ? AND share_id = ?').run(current().userId, id);
}

export type ShareListing = Share & {
  /** What's shared: the folder's or item's name, and its look. */
  name: string;
  kind: 'folder' | 'clip' | 'note';
  color: string | null;
  icon: string | null;
  /** How many items the link shows now (1 for an item). */
  items: number;
};

/** Every share, live ones first, newest first. Shares of deleted folders and items are gone. */
export function listShares(): ShareListing[] {
  return udb()
    .prepare(
      `SELECT s.*,
              coalesce(f.name, i.title, '') AS name,
              CASE WHEN s.folder_id IS NOT NULL THEN 'folder' ELSE i.kind END AS kind,
              f.color, f.icon,
              CASE WHEN s.folder_id IS NOT NULL THEN (SELECT count(*) FROM item_folders x WHERE x.folder_id = s.folder_id) ELSE 1 END AS items
       FROM shares s LEFT JOIN folders f ON f.id = s.folder_id LEFT JOIN items i ON i.id = s.item_id
       ORDER BY (s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > unixepoch())) DESC, s.created_at DESC, s.id DESC`,
    )
    .all() as ShareListing[];
}

/** The ids of folders with a live share (marked as shared wherever folders appear). */
export function sharedFolderIds(): Set<number> {
  const rows = udb().prepare(`SELECT folder_id FROM shares WHERE folder_id IS NOT NULL AND ${LIVE}`).pluck().all() as number[];
  return new Set(rows);
}

// --- the viewer's side ------------------------------------------------------------------------

/**
 * Whose share a link is: looked up in users.db by the token's hash. No user context needed.
 * Unknown tokens, and links of disabled accounts, give nothing.
 */
export function findShareLink(token: string): { userId: number; shareId: number } | undefined {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return undefined;
  const row = accounts
    .prepare(
      `SELECT l.user_id AS userId, l.share_id AS shareId FROM share_links l JOIN users u ON u.id = l.user_id
       WHERE l.token_hash = ? AND u.disabled = 0`,
    )
    .get(sha256(token)) as { userId: number; shareId: number } | undefined;
  return row;
}

/**
 * The live share for a link, as its owner (call inside runAs). A link whose share is gone (its
 * folder or item was deleted) is removed. The token is compared again against the share's own.
 */
export function liveShareByLink(link: { userId: number; shareId: number }, token: string): Share | undefined {
  const share = getShare(link.shareId);
  if (!share) {
    accounts.prepare('DELETE FROM share_links WHERE user_id = ? AND share_id = ?').run(link.userId, link.shareId);
    return undefined;
  }
  if (share.token !== token || !isLive(share)) return undefined;
  return share;
}

/** Notes when the link was last opened, at most once an hour. */
export function touchShare(share: Share, now = Math.floor(Date.now() / 1000)) {
  if (share.last_opened_at && now - share.last_opened_at < 3600) return;
  udb().prepare('UPDATE shares SET last_opened_at = ? WHERE id = ?').run(now, share.id);
}

/** What a share shows of an item in its list: never a clip's own note. */
export type SharedSummary = Pick<Item, 'id' | 'kind' | 'title' | 'url' | 'site_name' | 'excerpt' | 'icon_asset' | 'hero_asset' | 'created_at'> & {
  /** A note's text (a note is its text); empty for clips. */
  note: string;
};

/** Most items a share lists. */
export const SHARE_LIST_MAX = 500;

/** The ids-in-share condition, for the share's folder or item. */
function inShare(share: Share): { sql: string; param: number } {
  return share.folder_id != null
    ? { sql: 'i.id IN (SELECT item_id FROM item_folders WHERE folder_id = ?)', param: share.folder_id }
    : { sql: 'i.id = ?', param: share.item_id! };
}

/** The share's items, in the folder's order (newest first). */
export function shareItems(share: Share): SharedSummary[] {
  const { sql, param } = inShare(share);
  return udb()
    .prepare(
      `SELECT i.id, i.kind, i.title, i.url, i.site_name, i.excerpt, i.icon_asset, i.hero_asset, i.created_at,
              CASE WHEN i.kind = 'note' THEN substr(i.note, 1, 400) ELSE '' END AS note
       FROM items i WHERE ${sql} ORDER BY i.created_at DESC, i.id DESC LIMIT ?`,
    )
    .all(param, SHARE_LIST_MAX) as SharedSummary[];
}

/** One of the share's items, whole, if it's in the share. A clip's own note is blanked. */
export function shareItem(share: Share, itemId: number): Item | undefined {
  const { sql, param } = inShare(share);
  const item = udb().prepare(`SELECT i.* FROM items i WHERE i.id = ? AND ${sql}`).get(itemId, param) as Item | undefined;
  if (item && item.kind === 'clip') item.note = '';
  return item;
}

/**
 * One of a shared item's files, if the share may show it: a clip's archived files (linked to it),
 * and only the files a note's saved text names (a picture pasted into a note is linked at once,
 * before the note is saved).
 */
export function shareAsset(share: Share, itemId: number, assetId: string): { content: Buffer; mime: string } | null {
  const item = shareItem(share, itemId);
  if (!item) return null;
  const linked = udb().prepare('SELECT 1 FROM item_assets WHERE item_id = ? AND asset_id = ? LIMIT 1').get(itemId, assetId);
  if (!linked) return null;
  if (item.kind === 'note' && !noteAssetIds(item.note).includes(assetId)) return null;
  return readAsset(assetId);
}
