# Data model

Part of [ARCHITECTURE.md](../ARCHITECTURE.md). Code: `server/src/db.ts` (accounts),
`server/src/userdata.ts` (each user's data), `server/src/store/` (clips, folders, pages, files).

## The data folder

```
/data (DATA_DIR)
  users.db                          accounts (encrypted with the server key)
  userdata/<user id>/clips.db       one user's clips, notes and folders (encrypted with their key)
  userdata/<user id>/pages/ab/cd/   their saved pages: <uuid>.html.gz, encrypted (ab, cd: the
                                    name's first characters; items.page_file is the bare name)
  userdata/<user id>/assets/ab/cd/  their archived files, encrypted, named by keyed fingerprint
  logs/snaffle.log                  the server log (see operations.md)
```

Pages were all in `pages/` before Server 0.4.0. Opening a user's data moves any page still there
into its subfolder (`pagefiles.ts`), so an upgraded server sorts them once. That move isn't
undone by running an older release: after it, an older release can't find the pages (allowed
by the owner, 2026-12; see the release notes).

A data folder from the single-user version (a `clips.db` at the top) is refused at startup.

## `users.db`

| Table | Columns |
|---|---|
| `users` | username (unique, any case), scrypt password hash, WebAuthn user id, role (`admin` or `member`), disabled, `data_key` (the user's secret, wrapped with the server key), created, last seen |
| `sessions` | website sign-ins: token hash, user, expiry (30 days) |
| `api_tokens` | extension sign-ins: name (the device), token hash, last used; revocable in Settings |
| `passkeys` | WebAuthn credentials: id, public key, counter, transports, name, last used |
| `invites` | sign-up links: token hash, note (who it's for), created by, expiry (7 days), used at/by |
| `reset_links` | password-reset links made by the admin: token hash, user, expiry (24 hours) |
| `share_links` | which user's database a share link belongs to: token hash, user, share id (in their `shares`). Written with the share, deleted when it's stopped (and, for a share whose folder or item was deleted, the next time the link is opened) |

Tokens and links are stored only as hashes. Deleting a user cascades to their sessions, tokens,
passkeys, reset links and share links; their `userdata/<id>/` folder is deleted with them.

## Each user's `clips.db`

| Table | Columns |
|---|---|
| `folders` | name (unique, any case), description, color, icon (names from `server/src/shared/icons.ts`) |
| `items` | kind (`clip` or `note`), title, note, url, host (without `www.`, for browsing by site), site_name, byline, excerpt, text (readable text, for search; for a note, the words of its PDFs), page_file and page_bytes (the saved page), missing (JSON `[{url, reason}]` of what couldn't be archived), icon_asset (site icon), hero_asset (main picture), pdf_asset (a clipped PDF, shown in place of a saved page; migration 9), timestamps |
| `item_folders` | which folders each item is in (any number; none is "No folder"), and when it was added |
| `assets` | id (keyed content fingerprint), mime, bytes, created_at, width and height (pictures in notes, recorded at upload; null otherwise), text and pages (PDFs in notes: their words, read at upload, and page count; null otherwise) |
| `item_assets` | which item uses which file: a clip's archived files with the address each came from; a note's pictures and PDFs with `asset/<id>` as the address. Notes are linked on save to the files their markdown names (and unlinked from ones it no longer does); a file nothing uses is deleted |
| `items_fts` | FTS5 index over title, note, url, text; kept in step by triggers |
| `mail_in` | email in ([mailin.md](mailin.md)), one row: on/off, IMAP host, port, username, password (sealed with the user's mail key), address mode (`alias` or `own`), base address and alias tag, own address, allowed senders (one a line), folder_id (not a foreign key), since_at, uid_validity and last_uid (where reading got to), last note saved and last error |
| `mail_in_saved` | Message-IDs of emails saved, with the note made, so none is saved twice |
| `shares` | a folder or one item shared by link (exactly one of folder_id, item_id): token (the link's secret, so the owner can copy the link again; `users.db` has only its hash), title, message, allow_comments (for comments, not built yet), created_at, expires_at (null: until stopped), revoked_at, last_opened_at (at most hourly), comments_seen_at. Deleting the folder or item deletes its share |

- **Search**: FTS5 with the porter stemmer, ignoring accents. Ranked title > note > URL > page
  text (bm25 weights 10, 5, 2, 1). Snippets come from the index with matches highlighted. Folders
  whose name matches the search are shown as their own row above the results.
- **Several folders**: an item is in every folder `item_folders` lists for it, shown in the order
  they were added.
- **Deleting a folder** keeps its items: they stay in their other folders, and items in no other
  folder go to "No folder". It never deletes clips. A new folder gets
  the least-used colour, so folders look distinct. Creating a folder that exists (any case)
  returns the existing one.
- **Shares**: "shared" isn't a stored flag; a folder or item is shared while it has a share that isn't
  revoked or expired, and has at most one such share. Stopping a share and sharing again makes a new
  link, so the old one stays dead. Shares are in the owner's database, so backup and restore include
  them. See [security.md](security.md#share-links).
- **Bookmarks**: a clip with no saved page, readable text or PDF (`isBookmark` in
  `store/items.ts`): only the address, title, note, folders and site icon. Not a kind of its own,
  so the schema doesn't change and older releases show one as a clip. Saved by the extension's
  Clip bookmark or New note with a web address.
- **"Already clipped"**: addresses are compared ignoring http/https, `www.`, a trailing slash,
  the fragment, query order and tracking parameters (`utm_*`, `fbclid`…); a new clip's address
  is saved without tracking parameters or fragment (`server/src/urlkey.ts`).

## Saved pages and archived files

- **Saved pages** live as files beside the database, not in it, so it stays small: gzipped, then
  encrypted with the user's page key (`store/pages.ts`).
- **Archived files** (images, fonts, backgrounds, video posters, large stylesheets) are stored
  once per user in `assets/ab/cd/<id>`, where the id is an HMAC of the content keyed with the
  user's asset key: identical files are deduplicated across that user's clips, and nobody
  without the key can test whether a known file is in the archive. Two-level folders keep folder
  sizes small at millions of files. Text formats are compressed before encrypting; images and
  fonts already are (`store/assets.ts`).
- The snapshot refers to its files as `asset/<id>`. Deleting a clip deletes the files no other
  clip of that user uses. The site icon and main picture are archived files of the clip too.

How saved pages and their files are served: [security.md](security.md#saved-pages-are-untrusted-html).

## Migrations

Each database has its own list of migrations (`MIGRATIONS` in `db.ts` and `userdata.ts`), run in
order and tracked with `PRAGMA user_version`. A failed migration rolls back and leaves the
database as it was. Changes are additive so the previous release still works on newer data; the
rules are in [DEVELOPMENT.md](../../DEVELOPMENT.md#database-changes). User schema history: 1
initial, 2 theme colour and icon, 3 themes become folders, 4 site icon, 5 main picture, 6 several
folders per item, 7 picture sizes, 8 PDF words and pages, 9 clipped PDFs, 10 the old `themes`
table and `items.theme_id` removed, 11 `items.folder_id` removed (a copy of the first folder, kept
for releases before 6's list; Server 0.4.0 and earlier no longer run on schema 11), 12 shares,
13 email in.
`users.db`: 1 initial, 2 share links.

SQLite can't drop a column that has a foreign key, nor the key alone. A migration marked
`editsSchema` (10 and 11) removes the key from the table's stored definition (`dropForeignKey`) with
`PRAGMA writable_schema` and bumps `schema_version`, as SQLite documents for removing a
constraint; no data moves. Defensive mode is lifted for that migration only, and
`integrity_check` must pass before it commits.
