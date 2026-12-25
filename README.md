# Snaffle

[![Server image pulls](https://img.shields.io/endpoint?url=https%3A%2F%2Fsevanko90.github.io%2Fsnaffle%2Fdownloads%2Fimage.json)](https://github.com/sevanko90/snaffle/pkgs/container/snaffle)
[![Extension downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Fsevanko90.github.io%2Fsnaffle%2Fdownloads%2Fextension.json)](https://github.com/sevanko90/snaffle/releases)

Self-hosted web clipper: clip full pages from the browser with a note, file them in folders,
search everything from a website. One server can host a small group (friends, family): the
first account is the admin, who invites the others. Everyone's clips are private to them. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it works.

Website: https://sevanko90.github.io/snaffle/ (from `site/`). Privacy policy: [PRIVACY.md](PRIVACY.md).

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
- **Set up:** open http://localhost:8787, enter the code and choose a username and password, all
  on one page (you're the admin). The next page shows your **encryption key**: save it in your
  password manager.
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

### Safari

Download `snaffle-X.Y.Z-safari.dmg` from the
[latest release](https://github.com/sevanko90/snaffle/releases/latest), open it, drag Snaffle
to Applications, and open it once (that registers the extension). Then in Safari:
Settings → Extensions → enable Snaffle and allow it on all websites. Releases are signed with
Developer ID and notarised by Apple, so nothing else is needed. To update, install the new
version over the old one.

## Developing

To work on Snaffle itself (the development container, the extension dev server, building for
Safari, tests and releases), see [DEVELOPMENT.md](DEVELOPMENT.md).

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

Open the site, enter the setup code and choose the admin's username and password, all on one page.
Until setup is done the site only shows that page, and only someone who can read the server log
can complete it.

**Encryption key.** If `ENCRYPTION_KEY` isn't set, the server creates a key on first start and
shows it to you right after you create your account (never in the log). Then:

1. Save it in your password manager. Without it your data and backups can't be read by anyone.
2. Add it to the server's settings as `ENCRYPTION_KEY` (on a hosting platform, a secret
   environment variable). The server holds it only in memory until then: a reminder shows on
   every page, and Settings shows the key again.
3. If the server restarts before step 2, it starts **locked**: it shows what to do and changes
   nothing. Set the key, restart, and it unlocks. If it restarts before you created your
   account, setup simply starts again with a new key.

You can also set `ENCRYPTION_KEY` yourself before the first start (`npm run generate-key -w server`
prints one). Save it in your password manager then: setup doesn't show a key you chose.

Forgot your password: as admin, `docker compose exec app node dist/cli.js set-password`.
Other users ask the admin for a reset link (Admin → Manage → Password reset link).

### Users and invites

There's no open sign-up. The first account (made on the setup page) is the **admin**; the Admin
page lets them:

- **Invite** people: each link works once and expires after 7 days.
- **See space used**: per user (database, saved pages, images and fonts) and the disk's free
  space. Sizes come from the files on disk; the page shows no one's clips.
- **Manage accounts**: make a password reset link, disable an account (signs it out everywhere,
  including extensions), or delete it with all its data.
- **Back up** the whole server.

Each user's clips, notes and folders are in their own encrypted database, with their own keys
(derived from `ENCRYPTION_KEY`). This keeps users apart in the application; whoever holds the
server's key and data could decrypt everything, so only host it for people who trust you.

### Email in

Each user can forward emails (invoices, receipts) to Snaffle, and each becomes a note with its
PDFs and pictures. There's no mail server to run: in **Settings → Email in** they give an IMAP
mailbox of their own (server, username and an *app password* made in their mail provider's
security settings), and Snaffle reads only the mail sent to their Snaffle address there:

- a secret **+ address** made from theirs (me+snaffle-x7k2…@example.com; the provider must deliver
  +addresses, as most do), or
- **an address they give**, such as an alias that arrives in that mailbox.

Pictures an email shows from the web are left out, since fetching them can tell the sender. To
include them, forward to the same address with **+p** (or **-p**) before the @, such as
snaffle+p@example.com.

Saved emails move to a folder named **Snaffled** in the mailbox; other mail isn't touched. The
connection stays open and the mail server says when mail arrives, so there's no polling. Details:
[docs/architecture/mailin.md](docs/architecture/mailin.md).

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
2. Open the site, enter the code with a username and password for your account, and save the
   encryption key the next page shows.
3. Replace `REPLACE_ME` with that key in the platform's environment settings and redeploy.
4. Custom domain (e.g. an existing subdomain): add it on the platform (on Sliplane, the
   service's Domains tab), then point its DNS at the platform with a CNAME record to the target
   it gives you. Set `PUBLIC_URL` to the same `https://` address. HTTPS certificates are the
   platform's job. Do this before adding passkeys: they're tied to the hostname.

### NAS (Synology Container Manager and similar)

Paste [`deploy/compose.yaml`](deploy/compose.yaml) into a new project, with your settings in
its environment or `.env`. The server works with whatever `/data` is: a Docker volume, or a
shared folder such as `/volume1/docker/snaffle:/data`. It starts as root only to make that
folder usable, then runs as the folder's owner (or as `node` if root owns it), never as root,
so files on a share belong to you. To choose the user yourself, set `PUID` and `PGID` (your
DSM user's ids: `id` over SSH, often `1026` and `100`). Keep `/data` on the NAS's own disks,
not a network mount. If the server can't write to the folder, the log's first lines say what
it found and what to change. Needs Server 0.2.11 or later.

**Updating on Synology.** Container Manager has no equivalent of `docker compose pull`: restarting
or rebuilding a project reuses the image it already downloaded, so you stay on the old version.
Add `pull_policy: always` to the `app` service in the project's YAML, under its `image:` line:

```yaml
services:
  app:
    image: ghcr.io/sevanko90/snaffle:${SNAFFLE_VERSION:-latest}
    pull_policy: always
```

Then, to update: **stop** the project, and **build** it. With `pull_policy: always`, building
downloads the newest image before starting it. Your data in `/data` is kept.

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
  starting it, open its setup page, enter the setup code, open "Moving from another server?"
  and choose the backup (no need to fill in an account). Then everyone signs in as before.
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
  **Server 0.4.0** is one: it moves saved pages into subfolders, so going back to an older server
  needs them moved back first (the command is in its release notes and CHANGELOG.md).
  **Server 0.5.0** is another: it drops an old column that 0.4.0 still writes,
  so rolling back to 0.4.0 or earlier means restoring a backup made before upgrading.
- A backup first (Admin → Download backup) never hurts.

### Server log

Startups (with the version), database updates, account changes and errors go to the container's
output (`docker compose logs`, or your host's log view) and to `logs/snaffle.log` in the data
volume, so the history survives redeploys. It keeps the newest 1 MB plus 3 older files. Admins can
view and download it under **Admin → Server log**. It never contains keys, passwords, tokens or
anyone's clips; the one-time setup code is printed to the container output only.

### Going live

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
| `SHARING` | `on` | `off` turns sharing by link off for the whole server: Share buttons go, and every existing link stops working (they work again if it's turned back on). Share links use `PUBLIC_URL` |

## Licence

[MIT](LICENSE)
