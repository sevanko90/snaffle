# Operations

Part of [ARCHITECTURE.md](../ARCHITECTURE.md). How to install, configure and update is in
[README.md](../../README.md); this is how the server behaves.

## Container

- One image (`server/Dockerfile`, Node 26 on Alpine), one `/data` volume
- The image is kept small: the server and its dependencies are bundled by esbuild
  (`server/build-server.mjs`) into `dist/`, so only the encrypted-SQLite module (compiled C, this
  platform's binary alone) is left in `node_modules`. pdf.js is built text-only (no canvas). The
  final stage is plain Alpine with a stripped `node` binary copied in (no npm or yarn). htmx is
  copied into `static/` at build (`npm run build:static`).
  (`deploy/compose.yaml`). Works on a NAS that runs containers, a VPS, a home server or a
  container hosting platform. Behind HTTPS (a reverse proxy, or the platform's) for passkeys
  and for the extension; plain HTTP works on a home network.
- **Data folder ownership** (`server/src/privileges.ts`): the server starts as root only to sort
  out the data folder, then runs as its owner, never as root. A Docker volume runs as `node`; a
  NAS shared folder runs as the folder's owner, so its files stay yours; a folder created as root
  is given to `node`. `PUID` and `PGID` choose the user instead. It checks the user can really
  write there before carrying on.
- **Settings**: `PUBLIC_URL`, `ENCRYPTION_KEY`, `PORT`, `DATA_DIR`, `MAX_CLIP_MB`, `RP_NAME`,
  `ALLOW_NETWORK_FS`, `SHARING` (see the README). Server users are trusted not to share foolishly, so
  shares need no admin approval; `SHARING=off` is the admin's switch for the whole server.

## Startup

- **Network filesystems refused**: the server won't start if `/data` is on NFS, SMB/CIFS or a FUSE
  share, where SQLite locking is unreliable. `ALLOW_NETWORK_FS=1` overrides.
- **Locked mode** (`server/src/locked.ts`): if data exists but `ENCRYPTION_KEY` isn't set, a
  placeholder server starts instead. Every request gets an explanation; nothing is read or
  changed until the key is provided.
- **First run**: the setup code is printed to the console only (never the log file). See
  [security.md](security.md#signing-in).
- Each database is migrated when opened ([data-model.md](data-model.md#migrations)).
- **Email in**: every user's database is opened, and an IMAP connection started for each who
  has email in switched on ([mailin.md](mailin.md)), to the mail server they gave.

## Backup and restore

Admin → Download backup gives one `.tar.gz` of the whole server (`server/src/backup.ts`):

```
snaffle-backup.json                 manifest, with the key's fingerprint
users.db                            snapshot (VACUUM INTO, so it stays encrypted)
userdata/<id>/clips.db              snapshot of each user's database
userdata/<id>/pages/ab/cd/<uuid>.html.gz  every saved page those snapshots refer to
userdata/<id>/assets/ab/cd/<id>     every archived file they refer to
```

Everything in it is already encrypted, so it's unreadable without `ENCRYPTION_KEY`. A new, empty
server restores it from the setup page (same key required; the fingerprint explains a mismatch).
This is the route for moving hosts. Backups are format 3 (pages in subfolders) since Server
0.4.0; format 2 backups, with every page in `pages/`, still restore, and their pages are sorted
into subfolders when each user's data is first opened.

Email-in settings are in each user's database, so they come back with a restore and the new
server starts reading those mailboxes at once. When moving hosts, stop the old server first (or
turn email in off there), so two servers don't read the same mailbox.

## Log

Every line goes to the console and to `DATA_DIR/logs/snaffle.log`, so history survives
redeploys; the admin reads the latest lines on the Admin page or downloads it. Rotates at about
1 MB, keeping 3 old files. Never logs secrets or anyone's clips: the file isn't encrypted.

## Admin

- The server's version (from `server/package.json`) and a link to the GitHub repository.
- **Space used** per person, from file sizes on disk only: nothing opens or reads their data.
- **Compact**: gives back the empty space deleted clips leave in each user's database.
- Users (reset link, disable, enable, delete after typing the username), invites.
