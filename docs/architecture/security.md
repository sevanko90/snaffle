# Security

Part of [ARCHITECTURE.md](../ARCHITECTURE.md). Code: `server/src/crypto.ts`, `server/src/auth/`,
`server/src/app.ts` (headers), `server/src/routes/web.tsx` and `files.ts` (saved pages and files),
`server/src/routes/share.tsx` (share links).

## Encryption at rest

One secret, `ENCRYPTION_KEY` (the server key), protects everything:
- `users.db` is keyed with the server key directly.
- Each user has a random secret, stored in `users.db` wrapped (AES-256-GCM) with a key derived
  from the server key. It keys their database, and keys derived from it (HKDF) encrypt their
  saved pages and archived files and fingerprint those files, and seal the password of their
  email-in mailbox inside their database ([mailin.md](mailin.md#data-and-security)).
- Databases and their WAL use SQLite3 Multiple Ciphers (ChaCha20-Poly1305, via
  `better-sqlite3-multiple-ciphers`, so FTS5 search still works). Pages and files use
  AES-256-GCM. SQLite temp files are kept in memory.

So one key unlocks the whole server (backups, restore), while each user's data has its own keys:
files can't be mixed between users, and per-user export or re-keying stays possible. This was
chosen over password-locked per-user keys, which would block admin password resets and future
sharing; the server key holder can decrypt everything. Losing the key means losing the data.

What it guards against is lost or leaked disks, snapshots and backups, not the operator.
Whoever runs the server can read any user's data: with the key and the data folder, or by
resetting a password and signing in as them. The owner chose this (2026-12): a server that can
be examined when necessary is better here than one locked even to its operator. The admin pages
themselves show accounts and space used, never content. PRIVACY.md says the same to users.

- **First start without a key**: the server creates one in memory and shows it to the admin right
  after setup (`/setup/key`), and in Settings. It's never on the setup page itself, which anyone
  who reaches the server can open. The owner adds it to the host's settings. Until then a restart
  can't read the data, so the server starts locked (see [operations.md](operations.md)).
- `REPLACE_ME` (the value in `deploy/.env.example`) counts as no key. Keys under 32 characters
  are refused, and the development key is refused when `PUBLIC_URL` is HTTPS.
- Backup manifests carry a short fingerprint of the key, to explain a mismatch on restore.

Protects against volume snapshots, disk access at the host and leaked backups. Not against
someone controlling the running server, which must decrypt to search and display.

## Signing in

- **First-run setup**: while no account exists, every page redirects to `/setup`, which creates
  the admin account. The same form asks for a one-time code printed in the server log, so whoever
  reaches a fresh server first can't claim it. Setup can instead restore a backup, with the same
  code (sent in the `X-Setup-Code` header, checked before the upload is read). Wrong codes are
  throttled like passwords; a bad username or password is reported first and isn't a guess.
- **Passwords**: scrypt. Sign-in is throttled: after 8 failures for an address or a username
  within 15 minutes, further attempts are refused until the window passes.
- **Invite-only sign-up**: the admin creates a link (`/invite/<token>`, single use, 7 days); the
  invite is used up in the same transaction that creates the account.
- **Forgotten passwords**: the admin makes a reset link (`/reset/<token>`, single use, 24 hours),
  or uses the command-line tool (`create-user`, `set-password`).
- **Disabling** an account deletes its sessions and extension tokens and blocks sign-in.
- **Passkeys** via `@simplewebauthn/server` and the browser's WebAuthn JSON helpers. No identity
  provider: the server is its own relying party, so it needs HTTPS and a stable hostname
  (`localhost` works for development). Added from Settings after a password sign-in.
- **Extension**: signs in once with username and password and receives a per-device API token
  (Bearer). Tokens are listed and revocable in Settings; signing out in the extension revokes it.
- **Session cookie**: HttpOnly, SameSite=Lax, Secure when `PUBLIC_URL` is HTTPS, 30 days. Every
  form post has its Origin checked. Forms also work over plain HTTP at a network address (a
  NAS on the home network).

## Saved pages are untrusted HTML

- Scripts and event handlers are removed at capture, and pages are served with a
  `Content-Security-Policy: sandbox` header, so nothing in a clipped page can run as the website.
  The policy allows only what was archived: nothing loads from the original site.
  `Referrer-Policy: no-referrer`.
- The page is served at `/u/<user>/items/<clip>/page`, owner only, so its `asset/<id>` addresses
  resolve to `/u/<user>/items/<clip>/asset/<id>`. That route needs the owner's session and serves
  only files linked to that item (a note's pictures use the same route).
- Viewing: the page's frame (and the page itself, by its policy) is sandboxed with
  `allow-same-origin` but **never** `allow-scripts`. Same-origin lets its file requests carry the
  session cookie; with scripts off, nothing in the page can use that origin. Scripts and
  same-origin together would let a frame act as the site (and remove its own sandbox), so the two
  are never combined.
- Export ("page as saved") runs one script, Snaffle's own, pinned by its hash, so it has no origin
  and sends no cookie. Its files load through
  `/u/<user>/items/<clip>/p/<expires>-<signature>/asset/<id>` (the page gets a `<base>` with that
  path, so stylesheets' own relative addresses keep it): an HMAC of the item and expiry with the
  owner's own link key, valid for **one hour**, for that item only. These addresses are the only
  files served without a session, and the only ones sent with `Access-Control-Allow-Origin: *`
  (the export's fonts are cross-origin).
- Archived files are untrusted too (an SVG can contain scripts): served with their own sandbox
  policy and `nosniff`.
- Pictures in notes are uploaded by the signed-in owner to `POST /assets` (same-origin check as
  every form, 20 MB at most). Only PNG, JPEG, GIF and WebP are taken, judged by their first bytes,
  not the browser's word. A note serves only the pictures its markdown names (linked on save), and
  the note's rendering only shows pictures from its own files. An upload that's never saved in a
  note is deleted after a day (swept on the next upload).
- PDFs in notes go the same way (50 MB at most; taken only if `%PDF-` is in the first kilobyte).
  Their words are read on the server with pdf.js (JavaScript, no native tools; no font loading,
  bounded in pages, characters and time). A note's PDF is served without the sandbox policy, since
  browsers won't show a PDF under one: only when stored as a PDF (a note's, or a clipped PDF tab's) and its bytes
  still start as one, only on the session route (the print export's signed route serves it sandboxed, as a
  download), `nosniff`, and framed only by the site (`frame-ancestors 'self'`, `X-Frame-Options`).
  The browser's own viewer shows it; any script a PDF carries runs, if at all, in that viewer's
  sandbox, not as the site. On phones and tablets it opens in its own tab.
- Evernote imports (`POST /import/enex`) are sent by the signed-in owner's page with an
  `X-Snaffle-Import` header (another site can't add one without CORS, which the website doesn't
  allow). The file is parsed as it streams in and never written to disk unencrypted; at most
  500 MB. The XML parser (saxes) reads no DTDs and fetches nothing, so no external entities or
  entity expansion. ENML becomes markdown (rendered as every note is: no raw HTML) or, for a web
  clip, a saved page (served sandboxed as any). Files are judged by their first bytes, with the
  note upload limits.

- Pictures an email shows from the web are fetched by the server only for mail sent to the `+p` or
  `-p` address, from public addresses only, with limits
  ([mailin.md](mailin.md#pictures-from-the-web-mailinpicturests)). It's the only place the server
  requests an address someone else wrote.

## Share links

A folder or one clip or note can be shared by link (`/s/<token>`; 32 random bytes). Whoever has the
link sees a read-only copy and needs no account. Code: `server/src/store/shares.ts`,
`server/src/routes/share.tsx`.

- **Finding the share**: `users.db`'s `share_links` maps the token's hash to the owner and share id;
  the share itself (and the token, so the owner can copy the link again) is in the owner's encrypted
  database. Every request looks the link up again and checks the share is live (not revoked, not
  expired) and the owner not disabled, so stopping a share cuts off its page and files at once.
  Anything else, an unknown token included, gets the same "This link has ended" page (404), which
  says nothing about what was shared.
- **Reading as the owner, safely**: a share's requests run as its owner (`runAs`), who can see the
  whole library. So the share routes never call the general store functions with values from the
  request: they go through `shareItems`, `shareItem` and `shareAsset`, which check that the item is
  in the share (in the shared folder now, or the shared item) and return only what a share shows.
  **A clip's own note is never shown on a link** (it's blanked); a note's text is (the note is the
  content).
- **Files**: `/s/<token>/items/<id>/page`, `…/asset/<id>`, `…/icon`, `…/hero`. The saved page and
  its files get exactly the owner's sandbox policies (`routes/files.ts`), and the page is framed
  sandboxed without scripts, so the banner can't be covered or restyled by it. For a note, a file is
  served only if the note's **saved** text names it (`asset/<id>`), not merely because it is linked:
  a picture pasted into a note is linked at once, before the note is saved. PDFs keep their rule
  (no sandbox only when stored as a PDF and still starting `%PDF-`; framed only by the site).
  Files are cached for an hour at most, `private`, since a share can be stopped.
- **Limits**: share routes are throttled per address (3,000 requests in 10 minutes: a page view
  loads a saved page and its files). The page and its files send no referrer, so the link isn't
  leaked to sites the viewer follows a link to; the page carries the same `noindex` header as the rest.
- **Switching off**: `SHARING=off` hides the owner's pages and makes every link end, without
  deleting anything.

## Crawlers

`robots.txt` disallows everything and every response carries `X-Robots-Tag: noindex, nofollow, noarchive, noai, noimageai`.
