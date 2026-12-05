# Snaffle

Self-hosted web clipper: clip full pages from the browser with a note, file them in folders,
search everything from a website. One server can host a small group (friends, family): the
first account is the admin, who invites the others. Everyone's clips are private to them. See
[PLAN.md](PLAN.md) for the design.

## Quick start

Needs Docker. Runs on your machine at http://localhost:8787; see [Deploying](#deploying) for a
server with your own domain.

- **Get it:** make a folder and download the compose file and settings into it:
  ```bash
  mkdir snaffle && cd snaffle
  curl -O https://raw.githubusercontent.com/sevanko90/snaffle/main/deploy/compose.yaml
  curl -o .env https://raw.githubusercontent.com/sevanko90/snaffle/main/deploy/.env.example
  ```
- **Start it:** `docker compose up -d`
- **Get the setup code:** `docker compose logs app`
- **Set up:** open http://localhost:8787, enter the code, and create your account (you're the
  admin). The setup page shows your **encryption key**: save it in your password manager.
- **Keep the key:** in `.env`, replace `REPLACE_ME` with the key, then run `docker compose up -d`
  again. Until you do, the server locks itself at its next restart (nothing is lost).
- **Install the extension:** download the zip for your browser from the
  [latest release](https://github.com/sevanko90/snaffle/releases/latest), unzip it, and in
  Chrome or Edge open `chrome://extensions` → **Developer mode** → **Load unpacked** → choose
  the unzipped folder. Open its options, enter `http://localhost:8787` and sign in. (You can add
  more servers there, such as a live one and a local one; the popup then lets you choose where
  each clip goes.)
- **Clip:** click the Snaffle button on any page (or Alt+Shift+S).
- **Invite friends:** Admin → Create invite link (they'll need to reach your server, so deploy
  it with a domain and HTTPS first).
- **Update:** `docker compose pull && docker compose up -d`.

```
server/      Node 26 + Hono website and API, encrypted SQLite with FTS5 search
extension/   WXT browser extension (Chrome/Edge; Firefox build available)
deploy/      production compose file
```

## Development environment

Everything runs inside Docker; you don't need Node on your machine. Both ways below use the
same `docker-compose.yml`.

- **VS Code Dev Container**: install the Dev Containers extension, open this folder, click
  **Reopen in Container**. Terminals in VS Code then run inside the container.
- **Plain Docker**: `docker compose up` (first run builds the image and runs `npm install`).

The container stays running, so commands are fast. Run them from a VS Code container terminal,
or from your Mac with `docker compose exec app <command>` (that reuses the running container;
avoid `docker compose run`, which starts a new one each time).

### First run

```bash
cp .env.example .env              # optional: change the port
docker compose up                 # installs dependencies, starts the server on :8787
```

The log prints a one-time **setup code**. Open http://localhost:8787, which goes to the setup
page, enter the code and choose your username and password; this first account is the admin.
Passkeys work on `localhost` too (Settings → Add a passkey). To try a second user, create an
invite on the Admin page and open the link in a private window.

### Shortcut scripts

`scripts/dev.sh` (macOS, Linux) and `scripts\dev.ps1` (Windows PowerShell) save typing
`docker compose exec app …`:

| Command | What it does |
|---|---|
| `scripts/dev.sh` | start the container if needed, then the extension dev server, with both logs in one terminal. Ctrl+C stops the extension dev server; the website keeps running |
| `scripts/dev.sh logs` | follow the server log |
| `scripts/dev.sh stop` | stop the container |
| `scripts/dev.sh npm run typecheck` | run any command in the container |

On Windows use `.\scripts\dev.ps1` the same way. If PowerShell refuses to run it, allow local
scripts once with `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

### The extension

For development, run the extension dev server, which rebuilds and reloads the extension
whenever you save:

```bash
docker compose exec app npm run ext:dev
```

Then in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose `extension/.output/chrome-mv3-dev` (it shows as "Snaffle (dev)"). Open the extension's
options, enter `http://localhost:8787` and your login. Keep `ext:dev` running while you work;
reload the web page you're clipping after content-script changes. The dev server listens on
port 3000 (`WXT_DEV_PORT`), published by docker-compose.yml.

For a normal build instead (no dev server), run `npm run ext:build` and load
`extension/.output/chrome-mv3`; after changes, rebuild and click the reload icon on the card.

**Hot reload on Windows:** file-change events often don't reach the container when the code is
on the Windows drive. If saves aren't picked up, set `CHOKIDAR_USEPOLLING=true` in `.env` and
run `docker compose up -d`. This switches both the server and the extension dev server to
polling. Keeping the code inside WSL (`\\wsl$\...`) avoids the problem and is faster.

### Safari (on a Mac with Xcode)

**Using a release:** download `snaffle-X.Y.Z-safari.dmg` from the releases page, open it, drag
Snaffle to Applications, and open it once (that registers the extension). Then in Safari:
Settings → Extensions → enable Snaffle and allow it on all websites. Releases are signed with
Developer ID and notarised by Apple, so nothing else is needed. To update, install the new
version over the old one.

**Building it yourself:** Safari installs extensions inside a small Mac app, so this runs on the
Mac itself:

```bash
scripts/safari.sh
```

It builds the Safari version in the container, converts it to an Xcode project, compiles
**Snaffle Dev** (`SnaffleDev.app`, its own bundle id), and opens it once so Safari registers the
extension. Being a separate extension, it sits beside an installed release: create a Safari
profile for development (Settings → Profiles) and enable Snaffle Dev only there, with the
release enabled in your normal profile. `SNAFFLE_VARIANT=release` builds "Snaffle" itself. The
dev app is signed "to run locally", so Safari also needs: Settings → Advanced → "Show features for web
developers", then Develop menu → "Allow Unsigned Extensions" (Safari turns this off each time it
quits).

With an Apple Developer account, `SNAFFLE_SIGN=development SNAFFLE_TEAM_ID=<team id>` signs it
with your Apple Development certificate instead, and `SNAFFLE_SIGN=developer-id` with your
Developer ID one; `scripts/safari-dmg.sh` then packs, signs and (with an App Store Connect API
key) notarises a disk image. CI does this for `extension-v*` tags when the repository has these
secrets: `MACOS_CERT_P12` (the Developer ID Application certificate, base64), `MACOS_CERT_PASSWORD`,
`APPLE_TEAM_ID`, `NOTARY_KEY_P8`, `NOTARY_KEY_ID` and `NOTARY_ISSUER_ID`. Without them it builds an
unsigned app.

### Continuous builds and releases

`.github/workflows/build.yml` runs on every push: it type-checks, builds the server and its
Docker image, zips the Chrome, Edge and Firefox extensions, and builds the Safari app on a macOS
runner (unsigned, except for signed releases: see Safari above). Builds are downloadable from each run's page.

The extension and the server have **separate version numbers**, so either can be released on
its own:

| To release | Bump | Then push a tag | Result |
|---|---|---|---|
| The extension | `version` in `extension/package.json` | `git tag extension-v0.2.0 && git push origin extension-v0.2.0` | A GitHub release "Extension 0.2.0" with the zips and the Safari disk image. It's always the "latest release" the README links to |
| The server | `version` in `server/package.json` | `git tag server-v0.2.0 && git push origin server-v0.2.0` | The image `ghcr.io/sevanko90/snaffle` tagged `0.2.0`, `0.2` and `latest` (Intel and ARM), plus a "Server 0.2.0" release note |

The workflow refuses a tag that doesn't match the version in `package.json`. Keep the API
backwards compatible, since people update the extension and their server at different times.

### Useful commands (inside the container)

| Command | What it does |
|---|---|
| `npm run dev` | server with auto-reload (the container's default command) |
| `npm run typecheck` | type-check server and extension |
| `npm run ext:dev` | extension dev server with hot reload (load `extension/.output/chrome-mv3-dev`) |
| `npm run ext:build` | build the extension |
| `npm run build:firefox -w extension` | Firefox build in `extension/.output/firefox-mv3` |
| `npm run zip:all -w extension` | store-ready zips for Chrome, Edge and Firefox in `extension/.output/` |
| `npm run user:password` | reset a forgotten password (any user; others can also get a reset link from the admin) |
| `npm run generate-key -w server` | print a new random `ENCRYPTION_KEY` |

The development database lives in the `snaffle-data` Docker volume (not in this folder: SQLite
locking is unreliable through Docker Desktop's file sharing). Inspect it with
`docker compose exec app sh` then `ls /data`.

### Database changes

Migrations live in `server/src/db.ts` (accounts) and `server/src/userdata.ts` (each user's
data). Never edit a released one; append a new one. Changes must be **additive and
non-breaking**: a newer database has to keep working with the previous release, so people can
roll back. Add tables, or columns with defaults; don't rename, drop or repurpose anything. A change
that can't follow this needs clear written guidance (release notes and the Upgrading section) on
how to handle it before it ships.

## Deploying

With the published image (see Quick start), in a folder holding `deploy/compose.yaml`:

```bash
docker compose up -d
docker compose logs app      # shows the one-time setup code
```

Or build from source, from the repository root:

```bash
docker compose -f deploy/compose.yaml -f deploy/compose.build.yaml up -d --build
```

Open the site and enter the setup code. Until setup is done the site only shows the setup page,
and only someone who can read the server log can complete it.

**Encryption key.** If `ENCRYPTION_KEY` isn't set, the server creates a key on first start and
shows it on the setup page, after the setup code (never in the log). Then:

1. Save it in your password manager. Without it your data and backups can't be read by anyone.
2. Add it to the server's settings as `ENCRYPTION_KEY` (on a hosting platform, a secret
   environment variable). The server holds it only in memory until then: a reminder shows on
   every page, and Settings shows the key again.
3. If the server restarts before step 2, it starts **locked**: it shows what to do and changes
   nothing. Set the key, restart, and it unlocks. If it restarts before you created your
   account, setup simply starts again with a new key.

You can also set `ENCRYPTION_KEY` yourself before the first start (`npm run generate-key -w server`
prints one); the setup page then shows that key for you to check.

Forgot your password: as admin, `docker compose exec app node dist/cli.js set-password`.
Other users ask the admin for a reset link (Admin → Manage → Password reset link).

### Users and invites

There's no open sign-up. The first account (made on the setup page) is the **admin**; the Admin
page lets them:

- **Invite** people: each link works once and expires after 7 days.
- **See space used**: per user (database, saved pages, images and fonts) and the disk's free
  space. Sizes come from the files on disk; the admin can't see anyone's clips.
- **Manage accounts**: make a password reset link, disable an account (signs it out everywhere,
  including extensions), or delete it with all its data.
- **Back up** the whole server.

Each user's clips, notes and folders are in their own encrypted database, with their own keys
(derived from `ENCRYPTION_KEY`). This keeps users apart in the application; whoever holds the
server's key and data could decrypt everything, so only host it for people who trust you.

### Container hosting platforms (Sliplane and similar)

Hosting platforms don't use the compose file; you enter the same settings in their dashboard:

| Setting | Value |
|---|---|
| Source | the image `ghcr.io/sevanko90/snaffle:latest`, or this repository with Dockerfile `server/Dockerfile` and build context the repository root |
| Port | `8787`. Set `PORT=8787` in the environment (it's in `.env.example`): the platform routes your domain to that port and the server listens on it. Sliplane can also detect it |
| **Volume** | create one and mount it at **`/data`**. Everything is stored there; without it, data is lost on every redeploy |
| Health check path | `/healthz` (200 when healthy, 503 if the database can't be read; a locked server also answers 200, so it isn't restarted in a loop) |
| Environment | `PUBLIC_URL=https://clips.example.com` and `ENCRYPTION_KEY=REPLACE_ME` (mark it secret). You can paste [`deploy/.env.example`](deploy/.env.example) and edit it |

Then:

1. Deploy, and read the setup code from the platform's log view.
2. Open the site, enter the code, and create your account. Save the encryption key it shows.
3. Replace `REPLACE_ME` with that key in the platform's environment settings and redeploy.
4. Custom domain (e.g. an existing subdomain): add it on the platform (on Sliplane, the
   service's Domains tab), then point its DNS at the platform with a CNAME record to the target
   it gives you. Set `PUBLIC_URL` to the same `https://` address. HTTPS certificates are the
   platform's job. Do this before adding passkeys: they're tied to the hostname.

### Backup, restore, and moving hosts

- **Admin → Download backup** saves the whole server as one `.tar.gz`: snapshots of every
  database (safe while running), all saved pages and archived images and fonts, and every
  account with its passkeys and extension tokens. It's encrypted with `ENCRYPTION_KEY`, so it's safe to keep in cloud storage, and
  useless without the key. Each image is stored once however many clips use it, but with a
  large archive this download gets big (gigabytes); see below for incremental copies.
- **Incremental copies**: everything in the data volume is encrypted, and archived files never
  change once written, so you can also copy the volume with any file-level backup tool (Synology
  Hyper Backup, restic, rsync) and only new files are sent each time. Databases (`*.db`) are
  only safe to copy with the container stopped; otherwise rely on the download above for them.
- **Restore** onto a new, empty server: set its `ENCRYPTION_KEY` to your **old** key before
  starting it, open its setup page, enter the setup code, and choose "Restore backup". Then
  everyone signs in as before.
- **Move hosts** = download a backup, deploy elsewhere with the same key, restore, point your
  DNS at the new host. With the same hostname, passkeys and signed-in extensions keep working.

### Upgrading

- Pull the new image and restart (`docker compose pull && docker compose up -d`, or redeploy on
  your host). Any database changes are applied automatically: the accounts database at startup,
  each user's data the first time it's used. Each change is all-or-nothing, so a failure leaves
  that database as it was.
- Database changes are always additive (new tables, or new columns with defaults), so **rolling
  back** to the previous image is safe: it ignores what it doesn't know about. A release that
  ever has to break this will say so in its release notes, with steps.
- A backup first (Admin → Download backup) never hurts.

### Server log

Startups (with the version), database updates, account changes and errors go to the container's
output (`docker compose logs`, or your host's log view) and to `logs/snaffle.log` in the data
volume, so the history survives redeploys. It keeps the newest 1 MB plus 3 older files. Admins can
view and download it under **Admin → Server log**. It never contains keys, passwords, tokens or
anyone's clips; the one-time setup code is printed to the container output only.

- Set `PUBLIC_URL` to the address you'll use, e.g. `PUBLIC_URL=https://clips.example.com`.
- Put it behind HTTPS (a reverse proxy such as Caddy, or your host's built-in one). Passkeys require
  HTTPS, and the extension sends your clips and token to the server.
- Data lives in the `snaffle-data` volume (`/data`), all encrypted: `users.db` (accounts) and
  `userdata/<user id>/` per user (`clips.db`, `pages/`, `assets/`), plus the server log in
  `logs/` (the only unencrypted part; see Server log).
  The server refuses to start if `/data` is on a network filesystem (NFS/SMB);
  `ALLOW_NETWORK_FS=1` overrides this at your own risk.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `ENCRYPTION_KEY` | created at first setup if unset or `REPLACE_ME` (dev compose uses a dev-only key) | Encrypts database, saved pages and backups. Keep a copy: losing it loses the data |
| `PUBLIC_URL` | `http://localhost:8787` | Address the site is reached at (passkeys, secure cookies) |
| `PORT` | `8787` | Listen port |
| `DATA_DIR` | `./data` | Database and saved pages |
| `MAX_CLIP_MB` | `256` | Largest clip upload accepted (page plus its images and fonts). A reverse proxy in front may have its own, smaller limit |
| `ALLOW_NETWORK_FS` | unset | `1` to start even if `DATA_DIR` is on NFS/SMB |

## Licence

[MIT](LICENSE)
