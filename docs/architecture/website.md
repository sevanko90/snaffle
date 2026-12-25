# Website

Part of [ARCHITECTURE.md](../ARCHITECTURE.md). Server-rendered JSX (`server/src/views/`) with
htmx and one script, `server/static/app.js`. Routes in `server/src/routes/` (`web.tsx`,
`auth.tsx`, `admin.tsx`). How it looks: [DESIGN.md](../DESIGN.md).

## Routes

| Route | Page |
|---|---|
| `/login` | password form and "Sign in with a passkey" |
| `/setup` | first run, one form: setup code and admin account; or the code and a backup to restore (`PUT /setup/restore`) |
| `/setup/key` | straight after setup, admin only: the encryption key the server created, to save. Goes to Settings if the key came from the server's settings |
| `/` | the library: search, folders, list, reading pane |
| `/?q=…&folder=ID\|none&kind=clip\|note&page=N` | search, filter by folder ("No folder" is `none`) and kind (no control for it in the library any more; the address still works), page through |
| `/items/:id` | a clip or note: read, edit title and note, choose folders, export, delete |
| `/items/:id/print` | export: the clip's details and readable text, to print or save as PDF |
| `/u/:user/items/:id/page` | the saved page (sandboxed; owner only). `?print`: export of the page as saved |
| `/u/:user/items/:id/asset/:id` | an archived file of that page, or a picture in that note (owner's session; see [security.md](security.md#saved-pages-are-untrusted-html)) |
| `/u/:user/items/:id/p/:signature/asset/:id` | the same files for the "page as saved" export, without a session, for an hour |
| `POST /items/bulk` | the selection bar: add the ticked items to a folder, take them out of one, or delete them |
| `/notes/new` | new note (the top bar's New note; its arrow's menu has Import Evernote file…). "Add a web address" reveals an http(s) address: filled in, `POST /notes` saves a bookmark instead (see below) |
| `/import` | import from Evernote: `.enex` files, and where the notes go (a new folder named after the file, folders you have, or none) |
| `POST /import/enex` | one `.enex` file as the request body, read as it arrives; replies with a line of JSON every few notes, then the result (see below) |
| `POST /assets` | a picture for a note being edited (JSON: its id and markdown); see [security.md](security.md) |
| `POST /folders`, `/folders/:id`, `/folders/:id/delete` | create a folder (New folder… in the sidebar; goes to the new folder), edit or delete one (its menu in the sidebar; `back` is the library page to return to). `GET /folders/new` and `GET /folders/:id/edit` (`?delete`) are the folder dialog's contents. `GET /folders` goes to the library: there's no page of folders |
| `/shares` | Shared links: every link made, live ones first, with when each was last opened; Copy link, Stop sharing |
| `/shares/new?folder=ID` / `?item=ID` | share a folder (its ⋮ menu in the sidebar) or a clip or note (Share in its toolbar): title, message and how long the link works (until stopped, 1, 7 or 30 days); or, if it's shared, its link and Stop sharing |
| `POST /shares`, `/shares/:id/revoke` | make a link (or return the live one); stop one (`back`: where to return) |
| `/s/:token` | the share page, for anyone with the link (`?item=ID` opens one in the pane; `&view=text`, `&pdf=`). See below |
| `/s/:token/items/:id/page`, `…/asset/:id`, `…/icon`, `…/hero` | a shared item's saved page and files (see [security.md](security.md#share-links)) |
| `/storage` | Storage: every clip and note by the space deleting it frees (`?sort=oldest`: oldest first; `&page=N`), with the total; tick and delete (see below) |
| `/storage/frees?ids=…` | JSON: what deleting those items together frees (the selection bar on Storage) |
| `/settings` | change password, passkeys, extension tokens, email in |
| `GET /settings/email-in/status` | email in's status line alone; it refreshes itself while connecting |
| `POST /settings/email-in` | email in's form; its `action` is save, test (sign in and out), regenerate (a new + address) or remove. See [mailin.md](mailin.md) |
| `/admin` | admin only: server version, space used, users, invites, compact databases, server log, backup |
| `/invite/:token` | create an account from an invite |
| `/reset/:token` | choose a new password from a reset link |
| `/healthz` | health check for hosting platforms |

## The library (`/`)

- **Top bar**: as wide as the library (and the window, on every page: the same layout everywhere,
  so it doesn't move between pages). The logo sits over the sidebar (as wide as it), then the
  library's bar: what's shown (a folder's tile, name, count and description, or Everything / No
  folder), search, and the Reading pane switch; then Shared, **Tools** (a menu: Storage, Settings
  and, for the admin, Admin; marked current on those pages), Sign out and New note, which
  ends at the right edge of the list or pane. Below 900 px the bar takes its own line under the
  logo. With the pane open and the sidebar a rail, the logo shows its mark alone.
- **Sidebar**: Everything, No folder, and each folder with its icon, colour and count. A folder's
  **⋮ menu** (on hover, in place of the count; always shown on touch screens) has Edit folder… and
  Delete folder, which open a dialog beside the sidebar (a bottom sheet on phones): name,
  description, colour and icon; or the question whether to delete, saying how many items are in
  other folders too and how many go to "No folder". Saving or deleting comes back to the same page
  (Everything, if the deleted folder was shown). **New folder…**, under the folders, opens the same
  dialog, headed New folder, empty, with Create folder. The dialog sits near the top of the window
  whatever opened it, so a long folder list (which scrolls on its own, New folder… staying under
  it) never pushes it off the bottom. Search in a folder says "Search in <folder>".
- **Folders as icons** (900 px and up; a remembered choice, `snaffle:sidebar` in the browser):
  the button under New folder… shrinks the sidebar to a rail of folder tiles (names on hover) for
  a wider list, and the logo above it to its mark; New folder… becomes a + (same dialog). With the
  pane open between 1100 and 1399 px the sidebar starts as a rail; the button opens it out there
  (the list and pane narrow) until the pane closes, without changing the remembered choice.
- **Search as you type**: htmx replaces the count and results. Folders matching the search get a
  row above the results. 15 items a page; the pager is the list's footer.
- **Rows**: site icon, title, site, folders, date, and the clip's main picture. Folders: the first,
  then the second and "+N" (hover for the rest) on the next line. Below the title: the search
  snippet when searching (one run of text, line breaks shown as " · ", starting shortly before the
  first match, so the match is within the two lines shown), else the note, else the start of the
  page. A checkbox on each row;
  ticking any shows the floating **selection bar**: Add to folder (or to a new one: "New folder…"
  asks for its name in the bar), Remove from folder (only the
  folders the ticked items are in, with "2 of 3" counts), Delete.
- **Reading pane** (wide screens, 1100 px and up; on by default, and turning it off is remembered
  in the browser): a clip opens beside the
  list, Outlook style, with previous and next. Its links and forms stay in the pane (`hx-boost`),
  and saving or deleting refreshes the list. The first row opens with the pane. Previous and next
  carry on to the page before or after. A splitter between the list and the pane shares their
  width (drag it, or arrow keys when it has focus; double-click resets); the list's share is
  remembered in the browser and applied before the page draws. On narrower screens a row opens the clip page.
- **Fits the window** (900 × 600 px and up): the page itself doesn't scroll. The top bar and
  sidebar stay put; only the list's rows scroll, between its column headings and the
  pager (a long folder list scrolls in the sidebar). In the reading pane the toolbar, title,
  folders and note stay put and only the saved page (its frame, or the readable text) scrolls.
  Smaller windows and phones scroll the whole page.

## Storage (`/storage`, `store/storage.ts`, `views/storage.tsx`)

Under Tools in the top bar. Every clip and note (bookmarks too), 25 a page, **largest first**: by
what deleting it frees. **Oldest first** sorts by saved date, for clearing out what's no longer
relevant. Columns: title (opens the item), site, saved date, **Frees** and **Size**; the total at
the top is the user's whole folder on disk (database, pages and files: the admin's figure).

- **Sizes are of the files on disk** (gzipped and encrypted), read on each visit; not the sizes
  recorded at upload, which are before compression.
- **Size** is the saved page plus every file the item uses. **Frees** leaves out files another
  item also uses (archived files are stored once and shared, [data-model.md](data-model.md)): it's
  what deleting the item alone gives back.
- **Selection bar**: the library's, with only Delete. It shows what the ticked items free
  together, asked of `/storage/frees` (items can share files with each other, so their Frees
  don't add up), and the browser's confirm says it too. After deleting, Storage says
  "Deleted 3 items, 52.6 MB freed." (`POST /items/bulk` works it out before deleting when `back`
  is Storage).
- Phones (under 760 px): two lines a row, title and what it frees, then site, date and size.

## Sharing by link

The top bar's **Shared** opens `/shares`. A shared folder has a link mark beside its name in the
sidebar (adding to it publishes); `GET /api/folders` says which folders are shared. The routes are
404 when `SHARING=off`, and the Share entries are hidden.

**The share page** (`/s/:token`, `views/share.tsx`) is the library's list and reading pane, scoped to
the share and read-only, with no account links:
- a **banner**: "Shared by Bob · 3 Dec", the share's title (else the folder's name) and message, and
  "Archived copies, not the live pages";
- the **list**: the shared clips and notes as standard rows (site icon, title, site, the start of
  the page or the note, date), newest first, up to 500. No sidebar, search, selection or folders;
- the **reading pane**: title, site and link to the original, date, then the saved page (or readable
  text), a clipped PDF, or a note's text with its pictures and PDFs, all through the share's routes.
  No editing, folders, delete or export. The first item opens in it; a one-item share is just the pane.
- **Phones** (under 900 px): the list, then a chosen item as the whole page with "All items" to go
  back (plain links, `?item=`; no script needed).

Not built yet (#17): share notes, comments, and the shared mark on chips and pickers.

## A clip or note (`/items/:id`)

The same view serves the clip page and the reading pane (`ClipView`): title, site icon and site,
date, a link to the original, then its folders: "Choose folders" and a chip for each (× takes one
off). The list ticks folders and stays open; clicking a folder's name ticks it and closes the list;
"New folder…" creates one. Changes save when the list closes; the saved page in a card (or its readable text, whichever
it has); "Incomplete: N parts…" with what couldn't be archived and why; the note. Editing is on
demand. Actions: export, delete, open full size. A new note chooses its folders the same way.

**Bookmarks** (a clip with only the address; [data-model.md](data-model.md)): a muted "Bookmark"
badge after the site on library rows; the clip page and the share page say only the address was
saved, with a link to open it, and the date reads "Bookmarked". From New note: the title may be left
empty (the site's host is used), the button reads Save bookmark, and adding a picture first saves
it as a note (pictures belong to notes), so the address field goes.

**Exports**: "readable" (details and text) and "page as saved" (details above the snapshot, in
their own shadow root so the page's styles can't reach them). Both have a strip to switch
between them, print or go back; printing to PDF is the browser's.

**Notes** (a note's text, and the note on a clip) are markdown, rendered on the server with
markdown-it (`server/src/views/markdown.ts`): headings, lists, tables, quotes, code. Raw HTML in a
note shows as text. Links go only to `http(s):` and `mailto:` addresses; `http(s)://` and `www.`
addresses become links on their own; all open in a new tab. Tables are compact; their cells break
only between words, links anywhere (so long URLs don't squeeze the other columns), and a table
still too wide scrolls sideways (`.md` in `snaffle.css`, and the editor's `editor.css`). List previews show the words without
the markdown; search snippets come from the index, which holds the source.

**Pictures in notes** come only from the item's own files, written
`![description|size](asset/<id> "caption")` (the same relative path saved pages use; the form the
editor below writes) and served through the item's file route. Each sits centred on its own line;
the caption (the title, else the description) shows under it, small and italic. The size is a share
of the picture fitted to the note (its own width, recorded at upload, or the note's if narrower),
so it scales with the pane. Any other picture shows as its description: a note never loads
anything from elsewhere.

**PDFs in notes** are written `[Manual.pdf](asset/<id>)` and show as a chip (name and size). Under
the note, a PDF panel shows one in the browser's own viewer (a frame on the file route), with
Open (its own tab), Download (its name) and, with several, a switch (links with `?pdf=<id>`;
`app.js` swaps the frame instead, and a chip picks its PDF there). Phones and tablets, which don't
show PDFs in frames, get a card with Open PDF (CSS, `pointer: coarse`). Their words, read at
upload (`pdftext.ts`, pdf.js), are the note's `text`, so search finds them. A PDF clipped from a browser tab
is a clip whose `pdf_asset` is the PDF: its page shows the same panel ("Saved PDF") in place of a
saved page, and its words are the clip's `text`.

**Editing a note** uses the formatted (WYSIWYG) editor, Milkdown's Crepe
(`server/web/editor.ts`, bundled by esbuild into `static/editor.js` and `editor.css`), loaded by
`app.js` the first time a note is edited, and straight away on New note. Only the parts notes use
are built in (no code highlighting, maths or AI). It edits the markdown in place: the note's
textarea holds what it writes and the form posts it as before; with `preserveSource`, parts not
edited keep their exact text. Formatted / Markdown in the note's band switches to the source; the
textarea (with Add picture and paste or drop, `app.js`) is also what works without JavaScript or
until the editor loads. A clip's note stays a plain textarea. Web addresses become links as they are
typed (on the space or Enter after them) or pasted, using the reading view's own matcher
(`views/links.ts`); pasting an address over selected text links the text; Link in the / menu adds
one. (A typed address left as text would be saved as `https\://`, markdown's escape that keeps it
from linking; notes saved that way are read and edited as if it weren't there.)

**Unsaved changes are kept as a draft** in the browser (`app.js`; `localStorage`, key
`snaffle:draft:<id>`): the title and note of a clip or note, a moment after typing stops and at
once before the pane loads something else or the page goes. Folders aren't part of it (they save
themselves). Coming back to the item puts the draft back, in editing, with a line above the note
("Your unsaved changes are back", Discard). The draft remembers a fingerprint of the title and note
it began from; if the item has been saved elsewhere since (another tab, computer, the extension),
the line warns instead and offers Saved / Mine, which flips the title and note between the saved
version (as read; Save hidden) and the draft, in place of a diff; Keep mine (the draft is now
based on the new version); Save mine as a new note (`POST /notes`, title + " (my draft)", same
folders, the pictures it names linked to it too); and Discard mine, which asks first. Save, Cancel
and Delete end the draft (after a save the item matches it, so it's dropped when the item next
loads). Library rows with a draft show a Draft badge. Drafts stay in that browser only, and go after
30 days. Pictures added while editing are already the note's (below), so a draft's pictures last.

A picture or PDF pasted, dropped or uploaded while editing a note (also PDF in the / menu, Add picture or PDF in Markdown) goes to `POST /assets` with the note's
id and is linked to the note at once, so it shows straight away; the next save unlinks pictures
the note no longer names. On New note, the first picture saves the note first (`POST /notes` asking
for JSON; "Untitled note" without a title) and the page carries on as that note's page. On a clip
or note page and New note, Cmd or Ctrl + Enter saves from any field, as in the extension's popup.

## Import from Evernote (`/import`, `import/enex.ts`)

An Evernote export (`.enex`) is XML: notes with their title, dates, tags, source, ENML content
(XHTML) and files (base64; the content places them by MD5). `app.js` sends each chosen file as
the body of its own `POST /import/enex`; the server parses it with a streaming XML parser
(saxes) as it arrives, saving each note before reading on, and streams progress back. Nothing
is stored whole, and leaving the page stops the import (the notes so far are kept).
- **Written notes** become notes: ENML to markdown (Turndown, with rules for Evernote's media,
  ticks, checklists, code blocks and tables, whose first row becomes the heading). Pictures and
  PDFs become the note's files (same limits as uploads: 20 MB, 50 MB); other files are left out.
- **Web clips** (source `web.clip…`) become clips: the ENML is the saved page, its pictures the
  page's files, the first picture the main one.
- **Tags** become a last line, after `---`: "Imported tags from Evernote: …" (a clip's note).
  Snaffle has folders, not tags. A note's source address, if any, is a line there too.
- **Dates**: created and updated are kept. Encrypted text (`en-crypt`) needs Evernote's
  passphrase: it becomes "Encrypted text (not imported)". The result lists notes with such
  problems. A new folder that ends up empty (nothing imported) is removed.
- Up to 500 MB a file. Importing twice makes copies.

## Static files

Loaded once at startup and linked with a fingerprint of their content (`?v=…`), so browsers
cache them for good yet fetch a changed file straight after an upgrade (`server/src/static.ts`).
The note editor's bundle (`editor.js`, `editor.css`) is built from `server/web/` by
`npm run build:editor` (part of `build` and `dev`) and not kept in git.
