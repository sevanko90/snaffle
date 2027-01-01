# Changelog

Snaffle's server and browser extension are released separately, with their own version numbers. Newest first; each entry is the release's notes as published. The [Releases page](https://github.com/sevanko90/snaffle/releases) keeps the three newest of each, with their downloads.

## Extension 0.6.2 (1 January 2027)
Tag `extension-v0.6.2`.

Product photos on shops like nike.com no longer come out blank.

### Fixes
- **Looping photo carousels.** Some shops put a copy of every photo before and after the real ones, so the carousel can go round. If one of the slides was a video, the clip could open on a copy whose photo hadn't loaded, and show a blank. It now opens on the real first photo. Pages already clipped don't change: clip them again.

### Needs
As 0.6.0: Firefox 140 or later (142 on Android), and any server from 0.2.3.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.6.1...extension-v0.6.2

## Server 0.8.3 (25 December 2026)
Tag `server-v0.8.3`.

Setting up a new server takes one form instead of two steps.

### Changes
- **Setup on one page.** Enter the setup code from the server's log and choose your username and password together. The next page shows your encryption key to save, with what to do with it. It's no longer on the setup page itself. If you set `ENCRYPTION_KEY` yourself before the first start, setup doesn't show it back to you, so keep your own copy.
- **Restoring a backup** onto a new server is on the same page, under "Moving from another server?", with the same setup code.

Servers already set up aren't affected.

### Database
No changes.

### Extension
No update needed.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.8.3` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.8.2...server-v0.8.3

## Server 0.8.2 (23 December 2026)
Tag `server-v0.8.2`.

See which version your server is running.

### New
- **Version on the Admin page.** Under the heading: the version the server is running, so you can check an update has arrived, and a link to Snaffle on GitHub.

### Database
No changes.

### Extension
No update needed.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.8.2` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.8.1...server-v0.8.2

## Server 0.8.1 (23 December 2026)
Tag `server-v0.8.1`.

Forwarded emails can bring their web pictures with them.

### New
- **Pictures from the web, when you ask.** Many emails don't contain their pictures, only links to them, and Snaffle leaves those out because fetching them can tell the sender. To include them, add **+p** or **-p** before the @ of your Snaffle address: `snaffle+p@example.com`, or `you+snaffle-…-p@example.com`. There's nothing to set up in Snaffle, and Settings shows the address to use. Your mail provider must deliver it: +p needs + addresses.
- **Fetched once, then yours.** Snaffle fetches the pictures as it saves the note and keeps them as the note's own files, so opening the note never contacts the sender. The sender may see that one fetch, and your server's address.
- **Fetched carefully.** Only from public internet addresses (private network addresses are refused), with limits on number, size and time. Only PNG, JPEG, GIF and WebP pictures are kept, and hidden or tiny tracking pictures are skipped. If one can't be fetched, its description stays and the note says how many are missing.

### Changes
- **Allowed senders** in Settings is a fixed four lines that scrolls, instead of a box you can resize.

### Database
No changes.

### Extension
No update needed.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.8.1` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.8.0...server-v0.8.1

## Server 0.8.0 (22 December 2026)
Tag `server-v0.8.0`.

Forward emails to Snaffle and each one becomes a note.

### New
- **Email in.** Settings has a new **Email in** section. Give Snaffle the IMAP details of a mailbox of yours (with an app password), and emails sent to your Snaffle address become notes: invoices, receipts, bookings. Each note keeps the email's text and tables, its pictures, and its PDFs (attached and searchable), and ends with who the email was originally from and when. Snaffle then moves the email to a folder in your mailbox named **Snaffled**.
- **Your Snaffle address.** Either a secret + address made from yours (`you+snaffle-…@example.com`, if your provider delivers + addresses, as most do), with **New address** to replace it if it leaks, or any address of your own that arrives in the mailbox.
- **Only mail for Snaffle is read.** Snaffle reads only mail sent to your Snaffle address after you switch it on. Other mail is never opened, marked read or moved.
- **Allowed senders (optional).** List addresses or @domains. A sender only counts when your mail provider has checked the mail really comes from them (DMARC or DKIM), since anyone can fake a From line.
- **Choose a folder** for new notes, and **Test connection** to check the sign-in before saving. The test runs with a spinner and can be cancelled.
- **No repeated sign-ins.** Snaffle keeps one connection open and the mail server tells it when mail arrives. A wrong password stops it until you save the settings again, so your account doesn't get locked. Network trouble is retried, waiting longer each time.
- **Private and backed up.** The settings are in your own encrypted data, with the app password encrypted again on top, and are included in server backups. If you restore a backup onto a new server, stop the old one first: both would read the same mailbox.

### Database
User schema 13 adds two tables, `mail_in` (the settings) and `mail_in_saved` (emails already saved). Additive: 0.7.x still runs on the updated data.

### Extension
No update needed.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.8.0` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.7.4...server-v0.8.0

## Extension 0.6.1 (20 December 2026)
Tag `extension-v0.6.1`.

The Safari app is signed with Snaffle's renewed Developer ID certificate.

### Changes
- **Renewed signing.** The Safari app and its disk image are signed and notarised with the new Developer ID certificate, ahead of the old one expiring. Otherwise this is 0.6.0, with the shared styles and icons it takes from the server brought up to date.

### Needs
As 0.6.0: Firefox 140 or later (142 on Android), and any server from 0.2.3.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.6.0...extension-v0.6.1

## Server 0.7.4 (15 December 2026)
Tag `server-v0.7.4`.

See what takes space, and clear out what you no longer need.

### New
- **Storage.** A new page that lists your clips and notes by how much space deleting each would give back, so large ones are easy to find. **Oldest first** lists them by the date you saved them instead, for clearing out what's no longer relevant. The total at the top is what your library uses on the server.
- **What deleting really frees.** Pictures, fonts and styles from the same site are stored once and shared between clips, so deleting a clip gives back only what no other clip uses. **Frees** shows that; **Size** shows everything the clip uses, shared or not.
- **Delete several at once.** Tick clips and the bar says what deleting them together frees, and so does the confirm. Afterwards Storage says how much was freed.
- **Tools menu.** Settings and Admin move into a **Tools** menu in the top bar, with Storage, to leave more room.

### Database
No changes.

### Extension
No update needed.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.7.4` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.7.3...server-v0.7.4

## Server 0.7.3 (14 December 2026)
Tag `server-v0.7.3`.

Changes you haven't saved are kept as a draft, so opening another note no longer loses them.

### New
- **Unsaved changes are kept.** Edit a note or a clip's note (or a title), then open another item in the reading pane, or leave the page: your changes are kept in this browser. Go back to the item and it opens in editing with them back in, and a line says so. **Discard** goes back to the saved version. **Save** or **Cancel** ends the draft.
- **Draft badge.** Items in the library with unsaved changes show a small **Draft** badge, so changes you left behind are easy to find.
- **Saved somewhere else meanwhile?** If the item was saved in another tab, on another computer or from the extension after you started your draft, the line warns you instead. **Saved / Mine** flips between the two versions so you can compare them. Then choose **Keep mine** (save over theirs when you're ready), **Save mine as a new note** (keeps both), or **Discard mine**.

Drafts stay in the browser you typed them in, and are dropped after 30 days.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.7.3` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.7.2...server-v0.7.3

## Server 0.7.2 (13 December 2026)
Tag `server-v0.7.2`.

A splitter between the library's list and the reading pane, and note tables that fit.

### New
- **Resize the reading pane.** Drag the grip between the list and the reading pane to give either more room. With the grip focused, the arrow keys move it (Shift for bigger steps), and Home and End go to the ends. Double-click it to put it back. Your choice is remembered in this browser.
- **A narrow reading pane** shows **Open as page** and **Export PDF** as icons, so its buttons still fit on one line.

### Fixes
- **Tables in notes.** Narrow columns were squeezed to one letter a line ("w / a / tt / s"), while long links kept their width. Words in a table now stay whole, and long links wrap instead. Tables also use slightly smaller text, both when reading and when editing.
- **Folders as icons** no longer flashes the full sidebar for a moment when a page loads.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.7.2` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.7.1...server-v0.7.2

## Server 0.7.1 (13 December 2026)
Tag `server-v0.7.1`.

New folder now opens as a dialog, so it can't run off the bottom of the window when you have many folders.

### Fixes
- **New folder… with many folders.** The new folder form opened beside the button, so with a long folder list it ran off the bottom of the window and **Create folder** couldn't be reached. It now opens the same dialog as **Edit folder**, near the top of the window, headed **New folder**. In a very short window the dialog scrolls inside itself.
- **The New folder… button** was squashed to a thin strip under a long folder list. It stays full size under the list, and the list scrolls on its own.

### Changes
- **New folders can have a description** when you make them, as in **Edit folder**.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.7.1` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.7.0...server-v0.7.1

## Server 0.7.0 (12 December 2026)
Tag `server-v0.7.0`.

Bookmarks: save a page's address without the page, from the extension or from New note. Also fixes the admin page's user menu, and widens the top bar. Goes with **Extension 0.6.0**.

### New
- **Bookmarks.** A bookmark keeps a page's address, title, note, folders and site icon, but not the page itself. In the library it has a grey **Bookmark** label after the site. Its page says "A bookmark: only the address was saved, not the page", with a link to open it, and its date reads "Bookmarked". Shared links say the same.
- **A web address on New note.** **Add a web address** under the title saves a bookmark instead of a note, and the button reads **Save bookmark**. The title can be left empty; the site's name is used. Only `http` and `https` addresses are accepted.
- **Clip bookmark** in Extension 0.6.0 saves the same kind of bookmark from the browser.

### Fixes
- **Admin: the users' Manage menu** was cut off by the table, and **Delete permanently** sat over its label (#44). A disabled user's menu was see-through. **Delete permanently** now stays greyed out until the user's name is typed, instead of doing nothing when clicked.

### Changes
- **The top bar on every page** is laid out like the library's, across the full width, instead of in a 1200 px column.

### Left out of the 0.6.0 notes
These shipped in Server 0.6.0 but weren't in its notes:
- **Shared links are rate-limited.** Anyone with a link can open it, so each address can only make so many requests to shared links in a short time.
- **Shared folders are marked in the API.** `GET /api/folders` gives each folder a `shared` field, true while it has a live link, so a client can warn that adding to it publishes.

### Database
No changes. A bookmark is a clip with no saved page, which every server already stores.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.7.0` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: with `pull_policy: always` in the project's YAML (see the README's NAS section), stop the project and build it. Without it, stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.6.0...server-v0.7.0

## Extension 0.6.0 (12 December 2026)
Tag `extension-v0.6.0`.

Clip bookmark: save the page's address without the page.

### New
- **Clip bookmark.** **Clip page** now has an arrow beside it. Its menu has **Clip bookmark**, which saves the tab's address, title, your note and folders, and the site's icon, without reading the page. It's quick, and works on pages that don't clip well. ⌘/Ctrl + Enter still clips the whole page.

### Changes
- **Firefox asks before you start.** The add-on now declares what it sends (the page's content, its address and title, and your sign-in, only to your own server), which Firefox shows when you install it. It needs Firefox 140 or later (142 on Android).

### Needs
Firefox 140 or later (142 on Android). Any server from 0.2.3; Server 0.7.0 marks bookmarks as such in the library (older servers show them as clips with no saved page). Everything else as before: 0.3.0 for several folders, 0.4.0 for PDF tabs, 0.5.0 for suggested folders.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.5.0...extension-v0.6.0

## Server 0.6.0 (11 December 2026)
Tag `server-v0.6.0`.

Share a folder, or a single clip or note, by a link that needs no account. The reading pane is now on by default.

### New
- **Sharing by link.** Choose **Share folder…** from a folder's ⋮ menu, or **Share** on a clip or note. You can add a title and a message, and choose how long the link works (until you stop it, or 1, 7 or 30 days). Whoever has the link sees a read-only list and reading pane, which works well on a phone. A shared folder stays live: anything you add to it appears on the link, and a link icon beside it in the sidebar shows it's shared. Your own notes on clips are never shown on a link.
- **Shared** in the top bar lists every link you've made and when each was last opened, with **Copy link** and **Stop sharing**. A stopped or expired link shows "This link has ended" and nothing else.
- **For the admin:** `SHARING=off` turns sharing off for the whole server. Share buttons disappear and every link stops working, but nothing is deleted. Links use `PUBLIC_URL`, so set it to the address people can reach.

### Changes
- **The reading pane is on by default** in browsers that haven't chosen yet. If you've turned it off, it stays off.

### Database
User schema 12 adds the `shares` table, and accounts schema 2 adds `share_links`. Both only add tables, so 0.5.x still runs on the updated data.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.6.0` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.5.1...server-v0.6.0

## Server 0.5.1 (10 December 2026)
Tag `server-v0.5.1`.

Fixes the server not starting after updating to 0.5.0 on Intel and AMD machines (including Synology models with Intel CPUs).

### Fixes
- **0.5.0 didn't start on Intel and AMD**, failing with `Error loading shared library libatomic.so.1`. The smaller image left out a system library node needs there; ARM servers weren't affected. The image build now starts node on each platform before publishing, so this can't ship again.

### Before you update
Nothing new. If 0.5.0 never started on your server, your data wasn't changed, and the 0.5.0 notes still apply: download a backup first if you might go back to 0.4.0.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.5.1` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.5.0...server-v0.5.1

## Server 0.5.0 (10 December 2026)
Tag `server-v0.5.0`.

A smaller image, a fix for the library in narrower windows, and folder suggestions for the new popup. Goes with **Extension 0.5.0** (for suggestions; older extensions from 0.3.3 still work).

**Read "Before you update"**: this release removes an old database column that Server 0.4.0 still uses, so going back to 0.4.0 or earlier means restoring a backup.

### New
- **Folder suggestions for the extension.** The folder list the extension reads now says how many clips each folder has, when something last went into it and how many of a site's clips are in it, so Extension 0.5.0 can suggest folders as you clip.

### Fixes
- **Narrower windows with the reading pane open** (1100 to 1399 px wide): the folders start as icons as before, but the button under them opens them out again (the list and pane make room), and the icons end with a **+** for a new folder.

### Changes
- **A smaller image**: about 207 MB instead of 381 MB. Nothing to do.

### Database
User schema 10 and 11 remove leftovers: the old `themes` table and the `theme_id` and `folder_id` columns of items (folders have been their own list since Server 0.3.0). Each user's data is updated the first time it's used.

### Before you update
Server 0.4.0 and earlier still write `folder_id`, so they can't run on data this release has updated. To be able to go back, download a backup first (**Admin → Download backup**); restoring it on the older server is the way back.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.5.0` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.4.0...server-v0.5.0

## Extension 0.5.0 (10 December 2026)
Tag `extension-v0.5.0`.

A more compact popup, with one field for folders.

### New
- **One folder field.** The folders you've chosen sit in the field as chips. Type to find a folder, or type a new name and press Enter to make it (**New folder: name**). The list opens above the field: latest used first, ↑/↓ and Enter to pick, Backspace to take the last one off, Escape to close.
- **Suggested folders** under the field: the folders you've used most for this site, then the latest used, one click each. Needs Server 0.5.0.

### Changes
- **Smaller, tighter popup**: 13 px title and note (the title is no longer bold), smaller fields and button. The note keeps its height, so more of it shows, and it can no longer be resized.

### Needs
Server 0.5.0 for suggestions (older servers: no suggestions). Everything else: Server 0.2.3 or later, 0.3.0 for several folders, 0.4.0 for PDF tabs.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.4.3...extension-v0.5.0

## Server 0.4.0 (9 December 2026)
Tag `server-v0.4.0`.

Notes grow up: formatting, pictures, PDFs and a formatted editor, plus importing from Evernote. Goes with **Extension 0.4.3** (needed to clip PDF tabs; older extensions from 0.3.3 still work).

**Read "Before you update"**: this release moves your saved pages into subfolders, so rolling back to an older server needs one extra step.

### New
- **Formatted notes.** Notes are Markdown: headings, bold and italic, lists, checklists, tables, quotes, code and links, shown formatted when you read them. Existing notes carry over as they are.
- **A formatted editor.** Edit shows the note as it reads, with a formatting bar on selected text and a **/** menu for headings, lists, tables, pictures, PDFs and links. Addresses you type or paste become links. A switch in the note's header shows the Markdown instead. Cmd or Ctrl + Enter saves.
- **Pictures in notes.** Paste, drop or add a picture (PNG, JPEG, GIF, WebP, up to 20 MB). Resize it in the editor and give it a caption; it keeps its size when read.
- **PDFs in notes.** Drag or paste a PDF (up to 50 MB) into a note. It shows as a chip in the text, and below the note in the browser's own PDF viewer, with Open and Download, and a switch when there are several. On phones and tablets, a button opens it. Search finds the words inside it.
- **Clipped PDF tabs.** With Extension 0.4.3, clipping a tab that shows a PDF saves the PDF itself as the clip's saved copy, with its words searchable.
- **Import from Evernote.** New note now has an arrow with **Import Evernote file…**. Choose one or more `.enex` exports and where the notes go (a new folder named after the file, folders you have, or none). Written notes keep their formatting, pictures and PDFs; web clips keep their saved page; dates are kept. Evernote tags become a last line of each note ("Imported tags from Evernote: …") so search still finds them. Encrypted text can't be read without Evernote's passphrase and is marked; the result lists any note that needs a look. Up to 500 MB a file; keep the page open until it finishes.
- **Checklists** show tick boxes when read.

### Changes
- **Saved pages are filed in subfolders** (`pages/ab/cd/…`), like the other files, so no folder holds thousands of files. Existing pages are moved the first time each account is used after updating (the log says "moved N saved pages into subfolders").
- **Files need your session.** A saved page's pictures, fonts and stylesheets are only served to you while signed in; the export to print or PDF uses links that last an hour.
- Backups are format 3 (pages in subfolders). Backups from older servers still restore.

### Database
Additive: picture sizes, a PDF's words and page count, and a clip's PDF (user schema 7 to 9). Older servers ignore them.

### Before you update
Rolling back to an older server after this one has run needs the saved pages moved back, or the older server can't find them. With the container stopped, in the data volume:
```
find userdata -path '*/pages/*/*/*.html.gz' -exec sh -c 'mv "$1" "${1%/*/*/*}/"' _ {} \;
```
Or restore a backup made before updating: Admin → Download backup first never hurts.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.4.0` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.3.3...server-v0.4.0

## Extension 0.4.3 (9 December 2026)
Tag `extension-v0.4.3`.

Clip PDFs.

### New
- **PDF tabs.** Clipping a tab that shows a PDF saves the PDF itself (up to 50 MB, fetched with the site's sign-in) as the clip's saved copy. The website shows it in the browser's PDF viewer, and search finds its words. A PDF opened from your computer can't be clipped: drag it into a note on the website instead.

### Needs
Server 0.4.0 for PDF tabs (older servers say to update). Everything else: Server 0.2.3 or later, 0.3.0 for several folders.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.4.2...extension-v0.4.3

## Server 0.3.3 (8 December 2026)
Tag `server-v0.3.3`.

More room for the library: its controls move into the top bar, and the folders can shrink to icons. Goes with **Extension 0.4.2** (but works with 0.3.3 and later).

### Changes
- **Library controls in the top bar.** What you're looking at (a folder's tile, name, count and description), search and the reading pane switch now sit beside the logo, so the list gets their height. The top bar is as wide as the library: the logo sits over the folders, and New note ends at the right edge of the list or reading pane. The library now uses the whole width of the window. On small windows and phones the controls go on their own line under the logo.
- **A menu on each folder.** Point at a folder in the sidebar and a ⋮ button appears in place of its count, with Edit folder… and Delete folder. Both open a dialog beside the sidebar, and you come back to the same page afterwards.
- **Folders as icons.** A button under New folder… shrinks the sidebar to the folders' tiles (names on hover), so the list gets wider. Your choice is remembered.
- **Reading pane switch** is an icon alone, and switching the pane on and off no longer nudges the list or the top bar.
- The Clips and notes filter is gone, and so is the Library link while you're in the library (the logo takes you there).

### Fixes
- **Search results show their match.** When the word you searched for was a few lines down a page (in a list of features, say), the result showed the text around it without the match. The summary is now one run of text that starts just before the match, so the highlighted word is always in view.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.3.3` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.3.2...server-v0.3.3

## Extension 0.4.2 (8 December 2026)
Tag `extension-v0.4.2`.

Fonts come out right on more sites.

### Fixes
- **Missing fonts in some clips.** The extension keeps only the fonts a page uses, judged by the browser's list of files the page loaded. Some sites clear that list (theregister.com, for one), so their fonts were left out and the saved copy showed fallback fonts. A font is now also kept when the page has loaded it, by its family, weight, style and alphabet. Still only fonts the page used: an alphabet it didn't show stays out.

### Needs
Server 0.2.3 or later. Server 0.3.0 for several folders.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.4.1...extension-v0.4.2

## Server 0.3.2 (8 December 2026)
Tag `server-v0.3.2`.

The library fits the window. Goes with **Extension 0.4.2** (but works with 0.3.3 and later).

### Changes
- **Only the list scrolls.** On a window at least 900 × 600 px the library no longer scrolls as a whole: the top bar, heading, search and folders stay put, and only the list scrolls, between its column headings and the page numbers, which are now the list's footer. A long folder list scrolls by itself. Phones and small windows scroll the whole page as before.
- **Reading pane:** the clip's title, folders and note stay put; only the saved page scrolls. Next and previous carry on to the next or previous page of the list.
- **15 clips and notes a page**, down from 20, so a page fits on most screens.
- With the reading pane open, Edit folder shows just its pencil and the page numbers their arrows, so the folder's name has room.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.3.2` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.3.1...server-v0.3.2

## Extension 0.4.1 (8 December 2026)
Tag `extension-v0.4.1`.

Flat buttons, and the folder list fits in a short popup.

### Fixes
- **Choose folders in a short popup.** On a page you haven't clipped before the popup is shorter, and the folder list ran off its top, with "New folder…" cut off. The list now fits the room above the button, and "New folder…" stays in view under the folders, which scroll.
- **Buttons are flat**, as the design has them: a border, and a softer background on hover. They had a raised lower edge that moved on hover and press.

### Needs
Server 0.2.3 or later. Server 0.3.0 for several folders.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.4.0...extension-v0.4.1

## Server 0.3.1 (8 December 2026)
Tag `server-v0.3.1`.

Flat buttons, and a tidier folder heading. Goes with **Extension 0.4.1** (but works with 0.3.3 and later).

### Fixes
- **Buttons are flat**, as the design has them: a border, and a softer background on hover. They had a raised lower edge that moved on hover and press.
- **Reading pane** is a bordered button whether it is on or off, with the accent colour when on. It was plain text when off.
- **Edit folder** matches Reading pane and sits on the same line, level with the folder's name.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.3.1` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.3.0...server-v0.3.1

## Extension 0.4.0 (8 December 2026)
Tag `extension-v0.4.0`.

Clip into several folders at once.

### Changes
- **Choose folders.** The popup's folder dropdown becomes "Choose folders": tick as many folders as you like, and they show as chips below the button. A tick box keeps the list open for more; clicking a folder's name picks it and closes the list; × takes one off. The list opens upwards, so the button stays put while the chips wrap.
- **New folder…** at the bottom of the list makes a folder straight away and picks it.
- The popup starts with the folders you used last. Clipping a page again starts in the folders of its latest clip, and "Already clipped" shows its first folder and "+N" for the rest.

### Needs
Server 0.2.3 or later. Server 0.3.0 for several folders: with an older server you choose one folder, as before (and on servers before 0.2.6, clipping a page again no longer starts in its folder).

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.12...extension-v0.4.0

## Server 0.3.0 (8 December 2026)
Tag `server-v0.3.0`.

Clips and notes can be in several folders, and folders are managed from the library. Goes with **Extension 0.4.0** (but works with 0.3.3 and later).

### Changes
- **Several folders per clip or note.** On a clip (and in the reading pane), "Choose folders" sits under the site and date, with a chip for each folder; × takes one off. A tick box keeps the list open, a folder's name picks it and closes the list, and "New folder…" makes one. Changes save when the list closes. New notes choose folders the same way.
- **Library rows** show the first folder, then the second and "+N" (hover for the rest).
- **Selection bar:** "Move to folder" becomes **Add to folder** (with "New folder…") and **Remove from folder**, which lists only the folders the ticked items are in, with how many of them each holds.
- **No more Folders page.** Open a folder and its heading shows its colour, icon, description and count, with **Edit folder** for its name, description, colour and icon (a sheet from the bottom on phones). Deleting asks first and says what happens: items in other folders stay there, the rest go to "No folder". Nothing is deleted with a folder.
- The sidebar's counts follow changes made in the reading pane.

### Fixes
- Escape in a selection-bar menu closes the menu without clearing the ticks.

### Database
Adds a table of each item's folders (`item_folders`), filled from the folder each item is in now. Additive: you can go back to 0.2.12, which shows each item in its first folder only. Folder changes made while on 0.2.12 are lost when you update again (clips saved meanwhile keep their folder).

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.3.0` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.12...server-v0.3.0

## Server 0.2.12 (6 December 2026)
Tag `server-v0.2.12`.

Setup and sign-in work over plain HTTP on your network, and a smaller image. Works with any Extension from 0.3.3 (0.3.12 recommended).

### Fixes
- **"Forbidden" on setup and sign-in over plain HTTP** (for example a NAS at `http://nas:8787`). The site's pages told browsers to send no referrer, which also makes them send `Origin: null` on form posts; over HTTP at an address other than `localhost`, that left the server no way to tell the form came from its own page, so it refused every form. Its pages now send the referrer only to themselves (`Referrer-Policy: same-origin`): the check is as strict as before, and other sites still get nothing.

### Changes
- **Smaller image:** 68 MB to download, down from 81 MB (about 45 MB less on disk). The encrypted-SQLite module now keeps only the build for its platform, not its source and builds for eight platforms, and npm (unused at run time) is left out. Commands stay `node dist/cli.js …`.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.12` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

Passkeys still need HTTPS (or `localhost`); passwords work over HTTP.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.11...server-v0.2.12

## Server 0.2.11 (6 December 2026)
Tag `server-v0.2.11`.

NAS shared folders work as the data folder. Works with any Extension from 0.3.3 (0.3.12 recommended).

### Fixes
- **Synology shared folders as `/data`:** Server 0.2.10 ran as the folder's owner, but on Synology that user's access usually comes from the NAS's own permissions, which don't apply inside the container ("permission denied" on `/data/logs`). The server now checks it can really write as that user, and if not, adds read and write permission for them (nothing is taken away). If the NAS refuses, the log says which permission to give in File Station.
- The first line of the log says what the server found: `Data folder /data: owner …, mode …; running as …`.
- Started as a fixed user (a `user:` line in the compose file) that can't write to the data folder, the log now says to remove it, instead of only "permission denied".

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.11` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: stop the project, delete the old `ghcr.io/sevanko90/snaffle` image (Image), then start the project so it downloads the new one.
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.10...server-v0.2.11

## Server 0.2.10 (6 December 2026)
Tag `server-v0.2.10`.

Runs on a NAS out of the box. Works with any Extension from 0.3.3 (0.3.12 recommended).

### Fixes
- **Synology Container Manager (and other NAS):** the server could fail to start with "permission denied" creating `/data/logs`, when the data folder belonged to root or to your NAS user. It now starts as root only to make the data folder usable, then runs as that folder's owner (or the image's `node` user if root owns it), never as root. Files on a NAS share stay owned by you.
- `PUID` and `PGID` choose the user it runs as, as with many NAS images.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.10` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Synology Container Manager: in the project, stop, pull the image again (or rebuild the project), and start. Remove any `user:` line you added to work around the error.
- Sliplane: redeploy the service.

Installs on a normal Docker volume see no difference.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.9...server-v0.2.10

## Extension 0.3.12 (6 December 2026)
Tag `extension-v0.3.12`.

Much smaller clips of sites you clip often, and 360° product viewers saved properly.

### Changes
- **Stylesheets stored once.** A page's large stylesheets are kept as files instead of being copied into the saved page, word for word as the site sent them, in the same order. With Server 0.2.9, the same stylesheet is stored once for your whole library, so the second and later clips of a site take far less space. With an older server, stylesheets that use fonts or images stay in the page as before.
- **360° viewers and other drawings** (canvases) are saved as a picture at the size and shape shown on the page, shrunk and stored as WebP or JPEG like other photos. They were saved at their drawing size, which could squash them, as a PNG inside the page (1.8 MB on a TAG Heuer page, now about 150 KB). A viewer can now be the clip's main picture.

### Fixes
- Other extensions' stylesheets linked into a page are left out of the saved copy.

### Needs
Server 0.2.3 or later. Server 0.2.9 for stylesheets stored once.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.11...extension-v0.3.12

## Server 0.2.9 (6 December 2026)
Tag `server-v0.2.9`.

Stylesheets stored once for the whole library. Goes with **Extension 0.3.12** (but works with 0.3.3 and later).

### Changes
- **Stylesheets stored once.** Extension 0.3.12 sends a page's large stylesheets as files instead of copying them into every saved page. The server now fills in their fonts and images, so the same stylesheet (a shop's own CSS, a CMS's copy of Bootstrap) is one stored file however many clips use it. Every TAG Heuer clip after the first saves about 2.4 MB.
- The extension can now ask which version the server is, and what it supports.

### Fixes
- Fonts and images named inside web components' shared stylesheets now load in the saved copy.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.9` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Sliplane: redeploy the service.

Existing clips keep their stylesheets inside the page; clip a page again to get the saving.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.8...server-v0.2.9

## Extension 0.3.11 (6 December 2026)
Tag `extension-v0.3.11`.

Smaller clips (especially in Safari), and Safari no longer fails on big pages.

### Changes
- **Images you can't see aren't saved.** A saved page runs no scripts, so images it can never show (a carousel's other slides, closed menus, lightboxes and pop-ups) now get an empty stand-in of the same size instead of a file; the page lays out exactly as before. Images in a row you can scroll sideways are still kept. A watch shop page went from 9.6 MB to 3.5 MB.
- **Safari: transparent photos kept as JPEG.** Safari can't write WebP, so transparent product photos (cut-out watches, for example) stayed as large PNGs. They're now laid onto the plain colour behind them on the page and kept as JPEG, which looks the same in the saved page. Over a picture or gradient they stay PNG.
- **The note gets the cursor** when the popup opens; the title is filled in from the page as before.

### Fixes
- Safari: big pages could fail with "Couldn't read this page (no reply from the page)". The page now answers straight away and sends what it read separately, however long its files take.
- The main picture is no longer skipped when its description mentions "icons" (LEGO's Icons range, for example).
- Safari: no time wasted re-encoding images that could only come out as PNG again.

### Needs
Server 0.2.3 or later. Main pictures in the library need Server 0.2.8.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.10...extension-v0.3.11

## Server 0.2.8 (6 December 2026)
Tag `server-v0.2.8`.

Pictures in the library, a smoother reading pane, and compacting databases from the admin page. Goes with **Extension 0.3.10** (but works with 0.3.3 and later).

### New
- **Main picture in the library.** Clips show their main picture (the product photo or lead image) as a small square at the end of the title column. The extension picks it while clipping, from Extension 0.3.10; older clips, notes and pages without a suitable picture show none.
- **Compact databases (admin).** Deleting clips leaves empty space inside a user's database that isn't given back to the disk. The admin page now shows how much is empty, in total and for each user, and a **Compact** button rebuilds the databases without it. As before, the admin page shows sizes only, never anyone's clips.

### Changes
- **Reading pane:** clicking anywhere in a row opens the clip, not just its title; turning the pane on opens the first clip in the list; the close button is gone (the Reading pane switch turns it off).

### Database
Adds one column (`hero_asset`, the main picture) to each user's database, empty for existing clips. Additive: older server versions keep working on it.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.8` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.7...server-v0.2.8

## Extension 0.3.10 (6 December 2026)
Tag `extension-v0.3.10`.

Main pictures for the library, and smaller clips.

### New
- **Main picture.** While clipping, the extension picks the page's main picture for the library: a large image near the top of the page's content, preferring a carousel's shown slide and the page's own share image; never a logo, banner, icon, or anything in the site's header, menu or footer. Pictures over 100 KB get a small copy for the list. Shown by **Server 0.2.8**; older servers ignore it.

### Changes
- **More images shrunk.** Images that hadn't loaded when you clipped (lazy-loaded further down, hidden slides and pop-ups) were kept at full size; they're now sized by the space they take on the page. Images in a closed lightbox or pop-up count as hidden and get a small copy.
- **PNG photos kept as JPEG.** Sites often save photos as PNG, several times bigger than needed. Large PNGs (over 100 KB) are now kept as JPEG, or WebP if they have transparency (in Safari, which can't write WebP, those stay PNG), but only when that makes them at most half the size: graphics such as screenshots and text stay PNG, untouched.

Re-clipping pages with these fixes: a Reddit thread went from 6.3 MB of images to 1.2 MB, a watch shop page from 8.2 MB to 3.5 MB, an outdoor shop's product page from 3.1 MB to 1.3 MB.

### Fixes
- A tab clipped before the extension updated kept clipping with the old version until the tab was reloaded. Each clip now uses the current version.

### Needs
Server 0.2.3 or later. Main pictures in the library need **Server 0.2.8**.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.9...extension-v0.3.10

## Server 0.2.7 (6 December 2026)
Tag `server-v0.2.7`.

A new clip page and a reading pane in the library. Goes with **Extension 0.3.9** (but works with 0.3.3 and later).

### New
- **Reading pane.** A "Reading pane" switch above the library list (remembered, on wide screens) opens clips beside the list instead of on their own page. Previous and next step through the list; editing, moving and deleting happen in the pane and the list updates. The folder sidebar stays (as a narrow rail of folder icons on smaller screens), and the list marks the open clip.
- **Redesigned clip page.** The clip leads instead of a form: site icon, title, site, date and size at the top; the folder as a chip that saves when you change it; your note in a soft box with an edit button. Save and Cancel appear only once you change something. Below, the clip in a card with a switch between **Page as saved** and **Readable text**, the incomplete parts (Details), and Open full size.
- **Wider saved page.** The clip page uses the window's width, so the saved page shows at (nearly) real size on a wide screen; details and readable text keep a comfortable width.

### Changes
- In the library, the site under each clip's title shows as a link (with an arrow) to the original page; the pen icon before each note is gone.
- Long titles wrap on the clip page instead of being cut off.

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.7` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.6...server-v0.2.7

## Extension 0.3.9 (6 December 2026)
Tag `extension-v0.3.9`.

Smaller clips: images are kept at the size they were shown at.

### Changes
- **Images shrunk to the size shown.** Sites often send photos far bigger than the space they fill. Each image is now kept at twice the size it was shown (sharp on high-resolution screens and in print), never below 320 px. Images the saved copy can't show (other carousel slides, closed tabs and menus) get a small copy. SVG, GIF, animated images and images already about the right size are left as they are. Photos stay JPEG; others become WebP (PNG in Safari).
- Images are shrunk before they count against a clip's 10 MB, so more of a big page fits; very large images that can be shrunk are now kept instead of skipped.

A product page with oversized photos came out about 30% smaller; sites that already send right-sized images (TAG Heuer, for example) change little.

### Needs
Server 0.2.3 or later. The new clip page and reading pane come with **Server 0.2.7**.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.8...extension-v0.3.9

## Server 0.2.6 (6 December 2026)
Tag `server-v0.2.6`.

A small one. Goes with **Extension 0.3.8**.

### Changes
- **Clipping a page again starts in the same folder.** The extension's "already clipped" lookup now includes the folder's id, so Extension 0.3.8 can pick the folder that page's latest clip is in. (Older extensions ignore it; with older servers, 0.3.8 matches the folder by name.)

### Database
No changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.6` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.5...server-v0.2.6

## Extension 0.3.8 (6 December 2026)
Tag `extension-v0.3.8`.

Carousels, clip sizes, and folders when clipping a page again.

### Changes
- **Carousels save their first photo.** Product pages whose photo gallery is a sliding carousel saved a copy of the last photo instead of the first. Now a clip shows the carousel's first photo (the main product image), even if you'd moved along. Other boxes the page had scrolled keep the position they had when you clipped.
- **Clipping a page again starts in the same folder** as that page's latest clip (if the folder still exists). Pages you haven't clipped still start in the last folder you used. Picking a folder yourself always wins.
- **Big pages clip faster.** Once a clip is close to its 10 MB limit, images that won't fit are no longer downloaded and then thrown away. They're listed as missing on the clip's page, as before.

### Behind the scenes
- A regression suite (`e2e/`) now checks page capture against test pages: lazy-loaded images, fonts, web components, carousels, the size limit, "Where you were", and more. It runs on pull requests that change the extension.

### Needs
Server 0.2.3 or later. Same folder when clipping again works best with **Server 0.2.6** (older servers: matched by folder name).

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.7...extension-v0.3.8

## Server 0.2.5 (6 December 2026)
Tag `server-v0.2.5`.

A big one: a new library, PDF export, site icons, and links in notes. Goes with **Extension 0.3.7**.

### New
- **A new library and search.** One compact row per clip or note: title with the site's icon, the site underneath, and up to two lines of your note (line breaks kept, with "+N more words" when it's longer). Clips without a note show the start of the clip. Folder and date sit in lined-up columns. Works on a phone too.
- **Pages.** 20 per page, with "Showing 21–40 of 248 · page 2 of 13" and page numbers, instead of Load more.
- **Move or delete several at once.** Tick clips (or the whole page) and a bar appears at the bottom: Move to folder, or Delete.
- **Search says how many matched**: "12 results for “sourdough”", updated as you type.
- **Export a clip as PDF.** "Export PDF" on a clip opens a print page with the clip's details (title, site, date, folder, address, your note) and either its readable text or the page as saved. "Save as PDF" is in the print dialog.
- **Site icons** for clips, in the library, search and on the clip page (for clips made with Extension 0.3.7; older clips show the site's first letter).
- **Links in notes.** Web addresses in notes (including bare `www.` ones) are clickable, on the clip page and in the library.
- **New folder icons**: tech, news, cooking and magic. The croissant is now a chef's hat.

### Changes
- **Folder colours** red, pink, blue and teal are easier to tell apart. Existing folders pick up the new colours.
- A clip page's title is a little bolder; fields, buttons and dropdowns are slightly smaller and squarer.

### Database
One new column (for site icons), added automatically on start. Older server versions still run on the updated database.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.5` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Sliplane: redeploy the service.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.3...server-v0.2.5

## Extension 0.3.7 (6 December 2026)
Tag `extension-v0.3.7`.

A refreshed popup, site icons, and better text for PDF export.

### New
- **Redesigned popup.** If you've clipped the page before, a band at the top says so, with the folder and an Open link. The note comes before the folder, and the controls are a little more compact.
- **The Snaffle name opens your Snaffle website** (the selected server, if you have more than one), shown by an arrow after the name.
- **Site icons.** Clips now save the site's icon, which the website shows in the library, search and on the clip page.
- **Paragraphs kept.** Clipped articles keep their paragraph breaks in the saved text, so the readable PDF export (Server 0.2.5) comes out in paragraphs. Clips made before this print as one block.
- **New folder icons and colours** to match Server 0.2.5.

### Needs
Server 0.2.3 or later. Site icons and the PDF export need **Server 0.2.5**.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.6...extension-v0.3.7

## Extension 0.3.6 (6 December 2026)
Tag `extension-v0.3.6`.

A small fix to the "Where you were" link added in 0.3.5.

### Fixes
- **"Where you were" now jumps to the right place.** On some pages (Reddit threads, for one), the link went nowhere, because it pointed at a button or icon that doesn't exist in the saved copy. It now points at the post, comment or section you were looking at.

Clips saved with 0.3.5 keep their old link; clip the page again to get the fixed one.

### Needs
Server 0.2.3 or later, as for 0.3.5.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.5...extension-v0.3.6

## Server 0.2.3 (6 December 2026)
Tag `server-v0.2.3`.

A small release to go with **Extension 0.3.5**.

- Serves the stylesheets the extension now saves for web components (as `text/css`). Without this, pages built from web components and clipped with Extension 0.3.5 look unstyled.

No database changes.

### Update
Server image: `ghcr.io/sevanko90/snaffle:0.2.3` (also tagged `latest`).
- Docker Compose: `docker compose pull && docker compose up -d`
- Sliplane: redeploy the service.


**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.2.2...server-v0.2.3

## Extension 0.3.5 (6 December 2026)
Tag `extension-v0.3.5`.

Clips now look like the page you saw, even on sites built from web components, and they stay a sensible size.

### What's new

**Pages built from web components now clip properly.** Many modern sites (MDN, Reddit, MSN, plenty of shops) build their menus, cards and feeds from web components, whose insides used to be left out of the saved copy. You'd get dropdown menus drawn open over the article, unstyled lists, or an empty feed. They're saved now, and styles shared between components are stored once rather than copied into each one.

**Clips focus on what's on screen.** A clip is for what you're looking at, plus a little either side:
- Stylesheets and fonts are saved first, then images, nearest the screen first.
- Each clip's files are capped at 10 MB. On a very image-heavy page, the far-away images are the ones left out (listed on the clip as usual). Files over 5 MB still ask first, and any you tick come on top.
- Web components more than three screens away aren't saved.

**Only what the page actually uses.** Sites' stylesheets often list a whole icon library and every font in every format and alphabet. Snaffle now saves just the icons and backgrounds the page is showing and the fonts it loaded. One shop page went from 27 MB and 613 files to under 10 MB.

**Progress while clipping.** The popup shows what's happening: reading the page, saving files (with a count and a bar), then uploading. No more wondering whether it's stuck.

**"Where you were."** If you'd scrolled down before clipping, the saved page still opens at the top, with a small link that jumps to where you were. Handy for feeds and long threads.

### Fixes
- Clipping some pages (Reddit, for one) failed with an error about `openOrClosedShadowRoot`.

### Needs
**Server 0.2.3 or later.** Older servers won't serve the component stylesheets, so those components would look unstyled.


**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.4...extension-v0.3.5

## Server 0.2.2 (6 December 2026)
Tag `server-v0.2.2`.

Server image: `ghcr.io/sevanko90/snaffle:0.2.2` (also tagged `latest`).
Update an existing install: `docker compose pull && docker compose up -d`.


**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.3...server-v0.2.2

## Extension 0.3.4 (6 December 2026)
Tag `extension-v0.3.4`.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.3...extension-v0.3.4

## Extension 0.3.3 (6 December 2026)
Tag `extension-v0.3.3`.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.2...extension-v0.3.3

## Server 0.2.1 (5 December 2026)
Tag `server-v0.2.1`.

Server image: `ghcr.io/sevanko90/snaffle:0.2.1` (also tagged `latest`).
Update an existing install: `docker compose pull && docker compose up -d`.


**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.1...server-v0.2.1

## Extension 0.3.2 (5 December 2026)
Tag `extension-v0.3.2`.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.1...extension-v0.3.2

## Extension 0.3.1 (5 December 2026)
Tag `extension-v0.3.1`.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.3.0...extension-v0.3.1

## Server 0.2.0 (5 December 2026)
Tag `server-v0.2.0`.

Server image: `ghcr.io/sevanko90/snaffle:0.2.0` (also tagged `latest`).
Update an existing install: `docker compose pull && docker compose up -d`.


**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.2.0...server-v0.2.0

## Extension 0.3.0 (5 December 2026)
Tag `extension-v0.3.0`.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.2.0...extension-v0.3.0

## Extension 0.2.0 (5 December 2026)
Tag `extension-v0.2.0`.

**Full Changelog**: https://github.com/sevanko90/snaffle/compare/server-v0.1.1...extension-v0.2.0

## Server 0.1.1 (5 December 2026)
Tag `server-v0.1.1`.

Server image: `ghcr.io/sevanko90/snaffle:0.1.1` (also tagged `latest`).
Update an existing install: `docker compose pull && docker compose up -d`.


**Full Changelog**: https://github.com/sevanko90/snaffle/compare/extension-v0.1.0...server-v0.1.1

## Server 0.1.0 (5 December 2026)
Tag `server-v0.1.0`.

Server image: `ghcr.io/sevanko90/snaffle:0.1.0` (also tagged `latest`).
Update an existing install: `docker compose pull && docker compose up -d`.


**Full Changelog**: https://github.com/sevanko90/snaffle/commits/server-v0.1.0

## Extension 0.1.0 (5 December 2026)
Tag `extension-v0.1.0`.

**Full Changelog**: https://github.com/sevanko90/snaffle/commits/extension-v0.1.0
