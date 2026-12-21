# Snaffle: architecture

A self-hosted web clipper: clip full web pages from the browser, add a note, file them in
folders, and search everything from a website. One server hosts a small, invite-only group; each
person's clips are private to them.

This file is the overview. The details are in [architecture/](architecture/):

| File | Covers |
|---|---|
| [data-model.md](architecture/data-model.md) | The data folder, `users.db`, each user's `clips.db`, saved pages and archived files, migrations |
| [security.md](architecture/security.md) | Encryption at rest, sign-in (setup, invites, passwords, passkeys, tokens), saved pages as untrusted HTML |
| [website.md](architecture/website.md) | Routes, the library (search, folders, selection, reading pane), clip page, exports, notes |
| [api.md](architecture/api.md) | The API the extension uses |
| [extension.md](architecture/extension.md) | Popup, capture (snapshot, files, image shrinking, main picture), options |
| [mailin.md](architecture/mailin.md) | Email in: forwarded emails become notes, read from the user's own IMAP mailbox |
| [operations.md](architecture/operations.md) | Container, data folder permissions, startup checks, locked mode, backup and restore, log, admin |

These describe what Snaffle does now. Planned work is in the
[GitHub issues](https://github.com/sevanko90/snaffle/issues) (e.g. comments on [shared links](https://github.com/sevanko90/snaffle/issues/17)); when it ships, the docs here are
updated to match. How to install and run it is in [README.md](../README.md); how to work on it, in
[DEVELOPMENT.md](../DEVELOPMENT.md); how it looks, in [DESIGN.md](DESIGN.md).

## Use cases

1. **Clip a page** (primary input). From the browser extension: saves a full snapshot of the page
   (styles inlined or archived; images, fonts and backgrounds archived as files), so it still
   renders if the original disappears, plus its readable text for search. While clipping you add
   a note and choose folders (any number), or leave it in "No folder".
2. **Search clips** (primary view). The website searches titles, notes, page text and URLs, with
   highlighted snippets. Filter by folder and by kind (clips or notes).
3. **Read clips** on the website: the clip page, or beside the library list in the reading pane.
   Export a clip to print or save as PDF.
4. **Ad-hoc notes** (secondary). Written on the website, with no web page attached. Searchable
   and filed like clips. Or **emailed in**: forward an email to your Snaffle address and it becomes
   a note with its PDFs and pictures, read from a mailbox of yours (no mail server to run).
5. **Research on a subject or project**, e.g. "Trip planning": a folder groups related clips and
   notes; a clip can be in several. General clips of interest stay in "No folder".
6. **Organise**: select clips and notes to add them to a folder, take them out of one or delete
   them; edit titles and notes; create folders, and rename, restyle or delete one from its heading.
   Storage lists clips by the space deleting them frees, or oldest first, to clear out.
7. **Share by link**: a folder ("For the plumber") or one clip or note, read-only, to someone
   without an account. The owner sees every link and when it was last opened, and can stop it.
8. **Host friends** (admin): invite people by link, watch space used per person, reset
   passwords, disable or delete accounts, back up the server. The admin pages show no one's clips,
   but the server key opens everything ([security.md](architecture/security.md#encryption-at-rest)).

## Overview

```
Browser extension (WXT)                     Docker container (one)
 popup: server, folder, note, Clip ──HTTPS──▶  Node 26 + Hono
 capture script: snapshot + text   Bearer     ├─ website: server-rendered JSX + htmx
 background: downloads, shrinks    token      ├─ API for the extension (multipart upload)
   and uploads page files                     ├─ SQLite (FTS5 search), encrypted
Website (any browser, phone too)  ──cookie─▶  └─ /data volume: users.db, userdata/<id>/…
```

- **One container, one volume, a database per user.** `/data/users.db` holds accounts; each user
  has `/data/userdata/<id>/` with their own encrypted `clips.db`, saved pages and archived files.
  A request runs "as" its signed-in user (AsyncLocalStorage, `runAs` in `server/src/userdata.ts`):
  the data code only ever sees that user's database, keys and folders, so a missing filter can't
  leak data between users. Item ids are per user. User databases are opened on first use and
  kept open. See [data-model.md](architecture/data-model.md).
- **Why SQLite, not Postgres:** Postgres is too heavy for the job. It's another service to run,
  configure and back up, it makes cloud hosting harder (a second container, or a paid managed
  database, where now one container and one volume will do), and nothing needs it: a small group's
  clips are a modest amount of data, well within what SQLite handles in one process.
- **Why a database per user, not one shared one:** separate databases make isolation structural
  and per-user delete/export a folder operation. Separation is at the application level (one
  server key unlocks everything, see [security.md](architecture/security.md)), so sharing between
  users stays possible.
- **The viewer shows only the archive.** A saved page is untrusted HTML served in a sandbox, and
  its policy blocks every request to other sites, so it looks exactly as archived (and viewing
  it tells no one). Parts that couldn't be archived (too big, failed download, video, embedded
  frames) are recorded with the reason and listed on the clip as "Incomplete".
- **Encrypted at rest** with one secret, `ENCRYPTION_KEY`. Protects against volume snapshots,
  disk access at the host and leaked backups; not against someone controlling the running
  server, which must decrypt to search and display.
- **Server and extension are released separately**, and each copes with older versions of the
  other (the API keeps accepting what older extensions send; the extension ignores what older
  servers don't offer).
