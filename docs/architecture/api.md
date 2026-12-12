# API (extension)

Part of [ARCHITECTURE.md](../ARCHITECTURE.md). Code: `server/src/routes/api.ts`. Mounted at
`/api`. Everything except `POST /api/auth/token` needs `Authorization: Bearer <token>`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/token` | username, password and device name → API token (throttled like the website's sign-in) |
| POST | `/api/auth/logout` | revoke this token |
| GET | `/api/me` | check the token: username, server version, `features` (`stylesheet-files`, `several-folders`, `pdf-clips`) |
| GET | `/api/folders` | folders for the popup: id, name, color, icon, count, shared (has a live share link), lastUsed (unix seconds or null); with `?site=<host>`, siteClips (that site's clips in it), for suggestions |
| POST | `/api/folders` | create a folder from the popup (returns the existing one if the name is taken) |
| GET | `/api/clips?url=…` | earlier clips of this page, for "already clipped": count, and the latest few with their `folders` (and `folder`, the first, for older extensions) |
| POST | `/api/clips` | save a clip (multipart): `meta` JSON, `html` snapshot with `snaffle-asset:<ref>` placeholders, one `asset:<ref>` file part per archived file. `meta.folderIds` (older extensions: `folderId`), and `newFolder` to create one as well. A PDF tab: `meta.pdf` names the file part that is the PDF, and there's no `html`; the server reads its words. A bookmark: no `html` and no `pdf` (at most the site icon as a file); every server version stores that as a clip with no page |

- Uploads are limited to `MAX_CLIP_MB` (256 MB by default); larger gets a 413 with the limit.
- **Compatibility**: server and extension are released separately. The server keeps accepting
  what older extensions send. The extension copes with older servers: it ignores a 404 from
  `GET /api/clips` (before 0.2.1), shows folders without colour or icon as grey folders, matches
  the latest clip's folder only when its id is sent (from 0.2.6), only stores stylesheets as
  files when `/api/me` lists `stylesheet-files`, chooses one folder at a time unless it lists
  `several-folders` (sending `folderId` as well, which older servers read), and shows no folder
  suggestions when `/api/folders` doesn't send `lastUsed` (before 0.5.0).
