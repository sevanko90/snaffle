# Snaffle

Self-hosted web clipper: clip full pages from the browser with a note, file them under themes,
search everything from a website. See [PLAN.md](PLAN.md) for the design.

```
server/      Node 26 + Hono website and API, SQLite (built-in node:sqlite) with FTS5 search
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
page, enter the code and choose your username and password. Passkeys work on `localhost` too
(Settings → Add a passkey).

### The extension

```bash
docker compose exec app npm run ext:build
```

Then in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose `extension/.output/chrome-mv3`. Open the extension's options, enter
`http://localhost:8787` and your login. After code changes, rebuild and click the reload icon on
the extension card.

### Useful commands (inside the container)

| Command | What it does |
|---|---|
| `npm run dev` | server with auto-reload (the container's default command) |
| `npm run typecheck` | type-check server and extension |
| `npm run ext:build` | build the extension |
| `npm run build:firefox -w extension` | Firefox build in `extension/.output/firefox-mv2` |
| `npm run user:password` | reset a forgotten password |
| `npm run generate-key -w server` | print a new random `ENCRYPTION_KEY` |

The development database lives in the `snaffle-data` Docker volume (not in this folder: SQLite
locking is unreliable through Docker Desktop's file sharing). Inspect it with
`docker compose exec app sh` then `ls /data`.

## Deploying

Generate an encryption key first and **store a copy in your password manager**. It encrypts
the database, every saved page and every backup. Without it your data can't be read, by
anyone, including you.

```bash
docker run --rm $(docker build -q -f server/Dockerfile .) node dist/cli.js generate-key
```

```bash
export ENCRYPTION_KEY=...         # the key from above
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml logs app      # shows the one-time setup code
```

Open the site, enter the setup code, and create your account. Until that's done, the site only
shows the setup page, and only someone who can read the server log can complete it. A new code
is printed on each restart until setup is finished.

Forgot your password: `docker compose -f deploy/compose.yaml exec app node dist/cli.js set-password`.

### Container hosting platforms

- Build from this repository: Dockerfile `server/Dockerfile`, build context the repository root.
- Port `8787`; a volume mounted at `/data`.
- Environment: `PUBLIC_URL=https://clips.example.com` and `ENCRYPTION_KEY` (as a secret).
- Custom domain: add it on the host, then a CNAME record (e.g. `clips`) pointing at the target
  the host gives you. Set the final hostname before adding passkeys: they're tied to it.
- Read the setup code from the host's log view.

### Backup, restore, and moving hosts

- **Settings → Download backup** saves one `.tar.gz`: database snapshot (safe while running),
  all saved pages, your account, passkeys and extension tokens. It's encrypted with
  `ENCRYPTION_KEY`, so it's safe to keep in cloud storage, and useless without the key.
- **Restore** onto a new, empty server: start it with the **same** `ENCRYPTION_KEY`, open its
  setup page, enter the setup code, and choose "Restore backup". Then sign in as before.
- **Move hosts** = download a backup, deploy elsewhere with the same key, restore, point your
  DNS at the new host. With the same hostname, passkeys and signed-in extensions keep working.

- Set `PUBLIC_URL` to the address you'll use, e.g. `PUBLIC_URL=https://clips.example.com`.
- Put it behind HTTPS (a reverse proxy such as Caddy, or your host's built-in one). Passkeys require
  HTTPS, and the extension sends your clips and token to the server.
- Data lives in the `snaffle-data` volume (`/data`): `clips.db` plus `pages/`, all encrypted.
  The server refuses to start if `/data` is on a network filesystem (NFS/SMB);
  `ALLOW_NETWORK_FS=1` overrides this at your own risk.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `ENCRYPTION_KEY` | required (dev compose uses a dev-only key) | Encrypts database, saved pages and backups. Keep a copy: losing it loses the data |
| `PUBLIC_URL` | `http://localhost:8787` | Address the site is reached at (passkeys, secure cookies) |
| `PORT` | `8787` | Listen port |
| `DATA_DIR` | `./data` | Database and saved pages |
| `MAX_CLIP_MB` | `64` | Largest page upload accepted |
| `ALLOW_NETWORK_FS` | unset | `1` to start even if `DATA_DIR` is on NFS/SMB |

## Licence

[MIT](LICENSE)
