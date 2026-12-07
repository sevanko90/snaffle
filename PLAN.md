# Snaffle: plan

A self-hosted web clipper: clip full web pages from the browser, add a note, file them in
folders, and search everything from a website. One server hosts a small, invite-only group; each
person's clips are private to them unless they share a folder or a clip by link.

## Use cases

1. **Clip a page** (primary input). From the browser extension: saves a full snapshot of the page
   (styles inlined; images, fonts and backgrounds archived as files), so it still renders if the
   original disappears, plus its readable text for search. While clipping you add a note and pick one or more folders, or leave it in "No folder".
2. **Search clips** (primary view). The website searches titles, notes, page text and URLs, with
   highlighted snippets. Filter by folder.
3. **Ad-hoc notes** (secondary). Written on the website, with no web page attached. Searchable
   and themable like clips.
4. **Research on a subject or project**, e.g. "Trip planning": a folder groups related clips and
   notes. A clip can be in several folders ("Kitchen" and "For the plumber"). General clips of
   interest stay in "No folder".
5. **Organise**: add clips and notes to folders and take them out, edit notes, delete items,
   rename and delete folders on the website.
6. **Host friends** (admin): invite people by link, watch space used per person, reset
   passwords, disable or delete accounts, back up the server. The admin can't see their clips.
7. **Share by link**, e.g. a list of things for a tradesman, or a collection to show a friend:
   share a folder (it stays live: what you add to the folder appears on the link) or one clip.
   Whoever has the link sees a read-only copy, can comment, and needs no account. You stay in
   control: you see every link you've made, when it was last opened, and can revoke it. See
   [Sharing](#sharing).

## Architecture

```
Browser extension (WXT)                     Docker container (one)
 popup: folder, note, Clip button  ──HTTPS──▶  Node 26 + Hono
 capture script: snapshot + text   Bearer     ├─ website: server-rendered JSX + htmx
 background: downloads page files  token      ├─ API for the extension (multipart upload)
                                               ├─ SQLite (FTS5 search), encrypted
Website (any browser, phone too)  ──cookie─▶  └─ /data volume: users.db, userdata/<id>/…
```

- **One container, one volume, a database per user.** `/data/users.db` holds accounts
  (users, sessions, extension tokens, passkeys, invites, reset links). Each user has
  `/data/userdata/<id>/` with their own `clips.db` (clips, notes, folders, extracted text), saved
  pages in `pages/` (gzipped, kept out of the database so it stays small) and archived files in
  `assets/`. A request runs "as" its signed-in user (AsyncLocalStorage); the data code only ever
  sees that user's database, keys and folders, so a missing filter can't leak data between
  users. Item ids are per user. User databases are opened on first use and kept open.
- **Why not one shared database or Postgres:** separate databases make isolation structural and
  per-user delete/export a folder operation; SQLite copes with a small group in one container.
  Sharing (see [Sharing](#sharing)) needs no shared database: a share lives in its owner's
  database, and `users.db` only maps a link to its owner.
- **Archived files** (images, fonts, backgrounds, video posters) are stored once per user in
  `assets/ab/cd/<id>`, where the id is an HMAC of the content keyed with the user's asset key:
  identical files are deduplicated across that user's clips, and nobody without the key can
  test whether a known file is in the archive. Two-level folders keep folder sizes small at
  millions of files. The snapshot refers to them as `asset/<id>`; the page is served at
  `/u/<user>/items/<clip>/page`, so they resolve to `/u/<user>/items/<clip>/asset/<id>`, served
  only for files that clip uses. That route needs no cookie (sandboxed pages can't send it):
  the unguessable fingerprint is the credential. Deleting a clip deletes files no other clip
  of that user uses. **To change before sharing:** a fingerprint seen once works for ever, so
  a revoked share could still fetch files this way. See [Sharing](#sharing), "Saved pages".
- **The viewer shows only the archive.** A saved page's policy blocks every request to other
  sites, so it looks exactly as archived (and viewing it tells no one). Parts that couldn't be
  archived (too big, failed download, video, embedded frames) are recorded with the reason and
  listed on the clip as "Incomplete".
- **SQLite with encryption** (see below). FTS5 full-text index kept in
  sync with triggers. Ranking: title > note > URL > page text.
- **Startup safety check**: the server refuses to start if `/data` is on NFS, SMB/CIFS or a FUSE
  file share, where SQLite locking is unreliable. Override with `ALLOW_NETWORK_FS=1`.
- **Encrypted at rest** with one secret, `ENCRYPTION_KEY`. `users.db` is keyed with it directly.
  Each user has a random secret, stored in `users.db` encrypted with a key derived from
  `ENCRYPTION_KEY`; it keys their database, and keys derived from it encrypt their pages and
  files and fingerprint the files. Separation between users is enforced by the application
  (chosen over password-locked per-user keys, which would block admin password resets and
  future sharing); the server key holder can decrypt everything. If unset on first start, the server
  creates it in memory and shows it on the setup page (after the setup code); the owner then
  adds it to the host's settings. Data stays in memory until the account is created; a restart
  without the key after that starts a "locked" placeholder that changes nothing.
  The database file and its WAL use SQLite3 Multiple Ciphers (ChaCha20-Poly1305, via
  `better-sqlite3-multiple-ciphers`, so FTS5 search still works); saved pages use AES-256-GCM
  with a key derived from the same secret; SQLite temp files are kept in memory. Protects
  against volume snapshots, disk access at the host, and leaked backups. It does not protect
  against someone controlling the running server, which must decrypt to search and display.
- **Backup and restore** (admin only): Admin → Download backup gives one `.tar.gz` of the whole
  server (snapshots of `users.db` and every user's database via `VACUUM INTO`, which keeps the
  encryption, plus the page and archived files each snapshot refers to, and a manifest). A new,
  empty server restores it from the setup page (same key required; the manifest carries a key
  fingerprint to explain mismatches). This is the route for moving hosts.
- **Crawlers**: `robots.txt` disallows everything and every response carries
  `X-Robots-Tag: noindex, noai`.
- **Saved pages are untrusted HTML.** Scripts are stripped at capture and pages are served with a
  `Content-Security-Policy: sandbox` header, so nothing in a clipped page can run as the website.

## Data model

`users.db`:

| Table | Purpose |
|---|---|
| `users` | username, scrypt password hash, role (`admin` or `member`), disabled, wrapped data secret, last seen |
| `sessions` | website login sessions (hashed tokens, 30-day expiry) |
| `api_tokens` | extension tokens (hashed), named per device, revocable |
| `passkeys` | WebAuthn credentials |
| `invites` | sign-up links (hashed token, note, 7-day expiry, used by) |
| `reset_links` | password-reset links made by the admin (hashed token, 24-hour expiry) |

Each user's `clips.db`:

| Table | Purpose |
|---|---|
| `folders` | id, name (unique), description, color, icon (`themes` before schema 3: kept for one release so rollback works, then removed) |
| `items` | id, kind (`clip` or `note`), folder_id (nullable; see below), title, note, url, host, site_name, byline, excerpt, text, page_file, page_bytes, missing (JSON), timestamps |
| `item_folders` | which folders an item is in (item_id, folder_id, added_at); no rows = "No folder" |
| `shares` | a folder or one clip shared by link (see [Sharing](#sharing)) |
| `share_notes` | the note shown for a clip in one share, instead of your own note |
| `share_comments` | the comment thread of a share |
| `assets` | id (keyed content fingerprint), mime, bytes |
| `item_assets` | which clip uses which archived file, and the URL it came from |
| `items_fts` | FTS5 index over title, note, url, text |

Deleting a folder takes its items out of it (those in no other folder end up in "No folder");
it never deletes clips. It also ends the folder's share, if it has one.

**Several folders per item** (schema 6): `item_folders` is filled from `items.folder_id`.
`items.folder_id` stays, and the code keeps it set to the item's longest-held folder (or null),
so the previous release still shows each item in one sensible folder after a rollback.

## Auth

- **Username and password** (scrypt). **First-run setup page**: while no account exists, every
  page redirects to `/setup`, which creates the admin account. It also asks for a one-time code
  printed in the server log, so whoever reaches a fresh server first can't claim it.
- **Invite-only sign-up**: the admin creates a link (`/invite/<token>`, single use, 7 days); the
  invite is used up in the same transaction that creates the account. Forgotten passwords: the
  admin makes a reset link (`/reset/<token>`, single use, 24 hours), or the command-line tool.
  Disabling an account deletes its sessions and extension tokens and blocks sign-in.
- **Passkeys** via `@simplewebauthn/server` and the browser's built-in WebAuthn JSON helpers. No
  identity provider: the server is its own relying party. Needs HTTPS and a stable hostname
  (`localhost` works for development). Add passkeys from Settings after a password login.
- **Extension** signs in once with username and password from its Options page and receives a
  per-device API token. Tokens are listed and revocable in Settings.
- Session cookie: HttpOnly, SameSite=Lax, Secure when `PUBLIC_URL` is HTTPS. Origin check on all
  form posts. Login throttled after repeated failures.

## Website pages

| Route | Page |
|---|---|
| `/login` | password form + "Sign in with a passkey" |
| `/` | search box (search as you type), folder sidebar, results list with snippets |
| `/?folder=ID` / `/?folder=none` | items in a folder / items in no folder |
| `/items/:id` | item detail: edit title and note, move folder, delete, view saved page |
| `/u/:user/items/:id/page` | the saved snapshot (sandboxed; owner only) |
| `/shares` | your share links: what each shares, created, expires, last opened, new comments; copy, revoke |
| `/s/:token` | a share: read-only list and reading pane, comments (no account needed) |
| `/s/:token/items/:id` | one clip of a share in the pane (the whole page on a phone) |
| `/s/:token/items/:id/page` | its saved snapshot (sandboxed) |
| `/notes/new` | new ad-hoc note |
| `/folders` | create, rename, restyle, delete folders |
| `/settings` | change password, passkeys, extension tokens |
| `/admin` | admin only: space used, users (reset link, disable, delete), invites, backup |
| `/invite/:token` | create an account from an invite |
| `/reset/:token` | choose a new password from a reset link |

List rows have inline "move to folder" and delete controls (htmx), so organising doesn't need a
page per item.

Notes are stored as plain text. Where they're shown (detail page, list and search previews),
`http(s)://` and `www.` addresses become links that open in a new tab; everything else is
escaped. The detail page shows the note this way until Edit swaps in the textarea.

## API (extension)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/token` | username + password + device name → API token |
| GET | `/api/me` | check token |
| GET | `/api/folders` | list folders for the popup (with whether each is shared) |
| POST | `/api/folders` | create a folder from the popup |
| POST | `/api/clips` | save a clip (multipart): `meta` JSON (`folder_ids`, or the older single `folder_id`, which keeps working for older extensions), `html` snapshot with `snaffle-asset:<ref>` placeholders, one `asset:<ref>` file part per archived file |

## Extension

- **Popup**: page title (editable), folder picker (several can be chosen; remembers the last
  ones used, with "No folder" and "New folder…"; shared folders are marked), note box, Clip
  button. Shortcut: Alt+Shift+S opens it.
- **Capture** (runs in the page on demand, via `activeTab` + `scripting`): runs Readability on a
  copy of the page for title and text; clones the DOM, removes scripts and event handlers,
  makes URLs absolute, fixes lazy-loaded images, and inlines stylesheets. Images, fonts and
  backgrounds are downloaded by the background worker (not bound by the page's CORS rules) and
  uploaded with the clip as separate files. Files over 5 MB (usually full-resolution photos)
  are set aside: the popup lists them with a thumbnail and size, unticked, and only ticked ones
  are kept (if the site reports the size up front, they aren't even downloaded unless ticked).
  Closing the popup leaves them out. Clips are for what's on screen plus a little either side:
  stylesheets and fonts are archived first, then images nearest the screen first, up to 10 MB
  per clip (large files you tick come on top; 50 MB per file at most). Web components are saved
  as declarative shadow DOM (shared component styles archived once), except those more than 3
  screens away. Anything left out is reported on the clip with the reason.
- **Options**: server URL, sign in, sign out.

## Sharing

A share is something the owner makes on purpose and can see and end at any time. Server users
are trusted not to share foolishly, so there's no admin approval; the admin can turn link
sharing off for the whole server (`SHARING=off`).

### What can be shared

- **A folder**: the share is live. Adding a clip to the folder puts it on the link; taking it
  out removes it. This is how a hand-picked list is made: make a folder ("For the plumber"),
  add clips to it, share it. A shared folder is marked as shared everywhere folders appear
  (sidebar, chips, pickers), because adding to it publishes.
- **One clip**: the same view with one entry.
- A folder or clip has at most one active share. "Shared" is not a stored flag: it means "has a
  share that isn't revoked or expired". Revoking and sharing again makes a new link, so the old
  one stays dead.

### Data

In the owner's `clips.db`:

| Table | Columns |
|---|---|
| `shares` | id, folder_id or item_id (one of them), token (the link's secret; the owner can copy the link again), title, message, allow_comments, created_at, expires_at (nullable), revoked_at, last_opened_at, comments_seen_at |
| `share_notes` | share_id, item_id, note: shown on the link instead of the owner's own note |
| `share_comments` | id, share_id, item_id (nullable: the clip it's about), name, body, created_at |

In `users.db`: `share_links` (token hash, user_id, share_id), to find whose database a link
belongs to. Written and deleted with the share.

- **Your own note is never shown on a link.** Each clip can have a share note instead, edited
  from the pane while viewing the shared folder ("Note for this share").
- Order on the link is the folder's order (newest first). Hand ordering, if wanted later, is a
  `position` column on `item_folders`.
- Deleting a clip deletes its share notes and nulls its comments' item_id. Deleting a folder or
  clip ends its share. Deleting an account deletes its `share_links`. Shares are in the owner's
  database, so backup, restore and per-user export include them.

### Reading a share safely

Viewing a share runs as its owner (`runAs`), which can see the whole library. So the share
routes never call the general store functions with values from the request. They go through a
small, separate module (`store/shares.ts`): `shareByToken`, `shareItems(share)`,
`shareItem(share, itemId)`, `shareAsset(share, itemId, assetId)`. Each checks that the item is
in the share (in the shared folder, or the shared clip) and returns only what a share shows.

`last_opened_at` is updated at most once an hour. Share routes are throttled per address.

### The share page (`/s/:token`)

The library's list and reading pane, scoped to the share, read-only:
- **Banner** across the top: "Shared by Bob · 3 Dec", the share's title and message, and
  "Archived copies, not the live pages".
- **List**: the shared clips as standard rows (site icon, title, site, date). No sidebar,
  search, selection bar or folder column.
- **Reading pane**: the clip view in a viewer mode: title, site, link to the original, date,
  share note, saved page or readable text. No editing, folders, delete or export. A
  one-clip share opens with the pane showing it.
- **Comments** below the list (a tab on a phone): one thread for the share. A comment can point
  at a clip: one written while a clip is open in the pane is about that clip (removable), shown
  as a chip that opens it, and the pane shows "2 comments about this" from the same thread.
  Name and comment; the name is remembered in the browser. No editing; the owner can delete
  comments. Limits: 2,000 characters a comment, 500 a share, throttled per address.
- **Phone**: the list, then the clip as the whole page, with back to the list. A share link is
  likely to be opened on a phone, so this is designed first, not squeezed down.
- Expired or revoked links show "This link has ended", with nothing about what was shared.

The owner sees new comments on `/shares` and on the shared folder ("3 new comments").

### Saved pages

A snapshot can't send a cookie, so its archived files are fetched without one. Today the file's
fingerprint is the credential, and it never expires. Before sharing, the page and its files move
under a capability in the path:
- Owner: `/u/:user/items/:id/v/:sig/page`, with files at `…/v/:sig/asset/:id`, where `:sig` is an
  HMAC of user, clip and an expiry a day ahead, made when the owner opens the clip.
- Share: `/s/:token/items/:id/page` and `…/asset/:id`, checked against a live share on every
  request, so revoking cuts off files too.

The old `/u/:user/items/:id/asset/:id` route goes. The print and PDF view use the owner's form.
Site icons and main pictures in library rows use that route today too; they load from the
website itself, not the sandbox, so they move to a route that needs the session cookie (and to
share routes on the share page).
The snapshot is shown sandboxed, as now, inside the share page, so the banner can't be covered
or restyled by the clipped page.

## Hosting

- `deploy/compose.yaml`: production container with a named `/data` volume.
- Works on a NAS that runs containers, a VPS, a home server, or a container hosting platform. Put
  it behind HTTPS (a reverse proxy such as Caddy, or your platform's built-in one) for passkeys and
  for the extension to talk to it
  safely.
- Backups: Admin → Download backup (encrypted). Optional later: scheduled backups to object
  storage.

## Phases

1. **Scaffold** (this commit): environment, server, website, auth incl. passkeys, extension.
2. **Shake-down**: install, create user, clip real pages, tune capture on awkward sites.
3. **Nice to have**: bulk select/move, clip a text selection only, Markdown in notes,
   Firefox build check, plain export (HTML + JSON) for leaving Snaffle entirely, scheduled
   offsite backups, key rotation command, Google sign-in (optional, env-gated).
4. **Sharing**, in this order, each shippable on its own:
   1. Several folders per item: schema 6, website (chips, picker, selection bar, folder page)
      and extension popup, with the artboards updated first.
   2. Saved pages and files under a capability (see [Sharing](#sharing), "Saved pages").
   3. Shares: `/shares`, the share page, share notes, `SHARING=off`.
   4. Comments.
