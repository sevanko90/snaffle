# Developing Snaffle

How to work on Snaffle itself. To run it, see the [README](README.md).

```
server/      Node 26 + Hono website and API, encrypted SQLite with FTS5 search
extension/   WXT browser extension (Chrome/Edge; Firefox build available)
deploy/      production compose file
```

## Setting up

Everything runs inside Docker; you don't need Node on your machine. Both ways below use the
same `docker-compose.yml`.

- **VS Code Dev Container**: install the Dev Containers extension, open this folder, click
  **Reopen in Container**. Terminals in VS Code then run inside the container.
- **Plain Docker**: `docker compose up` (first run builds the image and runs `npm install`).

The container stays running, so commands are fast. Run them from a VS Code container terminal,
or from your Mac with `docker compose exec app <command>` (that reuses the running container;
avoid `docker compose run`, which starts a new one each time).

## First run

```bash
cp .env.example .env              # optional: change the port
docker compose up                 # installs dependencies, starts the server on :8787
```

The log prints a one-time **setup code**. Open http://localhost:8787, which goes to the setup
page, enter the code and choose your username and password; this first account is the admin.
Passkeys work on `localhost` too (Settings → Add a passkey). To try a second user, create an
invite on the Admin page and open the link in a private window.

## Shortcut scripts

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

## The extension

For development, run the extension dev server, which rebuilds and reloads the extension
whenever you save:

```bash
docker compose exec app npm run ext:dev
```

Then in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose `extension/.output/chrome-mv3-dev` (it shows as "Snaffle (dev)"). Open the extension's
options, enter `http://localhost:8787` and your login. Keep `ext:dev` running while you work;
reload the web page you're clipping after content-script changes. The dev server listens on
port 8788 (`WXT_DEV_PORT`), published by docker-compose.yml.

For a normal build instead (no dev server), run `npm run ext:build`. It builds Chrome, Edge and
Firefox into `extension/.output/chrome-mv3`, `edge-mv3` and `firefox-mv3`; load the one for your
browser. After changes, rebuild and click the reload icon on the card.

**Hot reload on Windows:** file-change events often don't reach the container when the code is
on the Windows drive. If saves aren't picked up, set `CHOKIDAR_USEPOLLING=true` in `.env` and
run `docker compose up -d`. This switches both the server and the extension dev server to
polling. Keeping the code inside WSL (`\\wsl$\...`) avoids the problem and is faster.

**"Ports are not available" on Windows:** if `docker compose up` fails with
`bind: An attempt was made to access a socket in a way forbidden by its access permissions`,
Windows (Hyper-V/WinNAT, used by WSL2 and Docker Desktop) has reserved a block of ports that
includes one of ours. The blocks are picked at random, often at boot, so it comes and goes. See
them with `netsh interface ipv4 show excludedportrange protocol=tcp`, then either:

- set `DEV_PORT` or `WXT_DEV_PORT` in `.env` to a port outside those blocks, or
- in an admin terminal, run `net stop winnat` then `net start winnat` to release them. To stop
  it coming back, reserve our ports for yourself while WinNAT is stopped (reserved ports stay
  usable by Docker):
  `netsh int ipv4 add excludedportrange protocol=tcp startport=8787 numberofports=2`

## Safari (on a Mac with Xcode)

Safari installs extensions inside a small Mac app, so this runs on the Mac itself:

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

## Continuous builds and releases

`.github/workflows/build.yml` runs on every push: it type-checks, builds the server and its
Docker image, zips the Chrome, Edge and Firefox extensions, and builds the Safari app on a macOS
runner (unsigned, except for signed releases: see Safari above). Builds are downloadable from each run's page.
The extension and Safari builds run only when the push or pull request changes something they're
made from: `extension/`, `safari/`, `scripts/safari*`, the server files the extension imports
(`server/src/shared/`, `server/static/snaffle.css`), `package.json`, `package-lock.json` or the
workflow itself. Extension releases and manual runs always build them; server releases never do.

The extension and the server have **separate version numbers**, so either can be released on
its own:

| To release | Bump | Then push a tag | Result |
|---|---|---|---|
| The extension | `version` in `extension/package.json` | `git tag extension-v0.2.0 && git push origin extension-v0.2.0` | A GitHub release "Extension 0.2.0" with the zips and the Safari disk image. It's always the "latest release" the README links to |
| The server | `version` in `server/package.json` | `git tag server-v0.2.0 && git push origin server-v0.2.0` | The image `ghcr.io/sevanko90/snaffle` tagged `0.2.0`, `0.2` and `latest` (Intel and ARM), plus a "Server 0.2.0" release note |

The workflow refuses a tag that doesn't match the version in `package.json`. A server release
doesn't go through a pull request: commit the version bump and its CHANGELOG.md entry straight to
main, then push the tag. Its checks don't run again (every change reached main through a pull
request that ran them; the workflow refuses a tag that isn't on main), and the Intel and ARM
images are built side by side, ARM on GitHub's ARM runners. Keep the API
backwards compatible, since people update the extension and their server at different times.

**Download counts** (the README's badges) are published with the website, in `downloads/`:
`.github/workflows/pages.yml` runs `scripts/download-stats.mjs` daily and when the site changes.
GitHub forgets a deleted release's counts, so each run carries on from the published
`downloads/stats.json`, which also has the totals by date. Each run keeps a copy for 90 days (the
`download-stats` artifact on its page in Actions): if the published file is ever lost, put the
newest copy in `scripts/download-stats-start.json` and the counts carry on from it. Image pulls
include updates and automated pulls, so they aren't a count of people; they're read from the
package's page, as GitHub has no API for them, and the run fails (after publishing) if that page
changes.

## Useful commands (inside the container)

| Command | What it does |
|---|---|
| `npm run dev` | server with auto-reload (the container's default command); also builds the note editor (`server/web/`) and rebuilds it on change |
| `npm run build -w server` | what the image runs: type-check, bundle the server into `server/dist/` (esbuild), copy htmx and build the editor |
| `npm run build:editor -w server` | build the note editor bundle once (`server/static/editor.js`, `editor.css`) |
| `npm run typecheck` | type-check server and extension |
| `npm test -w server` | server tests (`server/test/`, a throwaway data folder each run; builds the static files and editor first, since some tests load the whole site) |
| `npm run ext:dev` | extension dev server with hot reload (load `extension/.output/chrome-mv3-dev`) |
| `npm run ext:build` | build the extension for Chrome, Edge and Firefox (`extension/.output/chrome-mv3`, `edge-mv3`, `firefox-mv3`) |
| `npm run build -w extension` | Chrome only (also `build:edge`, `build:firefox`, `build:safari`) |
| `npm run zip:all -w extension` | store-ready zips for Chrome, Edge and Firefox in `extension/.output/`, and the sources zip Firefox's reviewers build from (`extension/SOURCE.md`) |
| `scripts/check-sources-zip.sh` | after `zip:all`: check that the sources zip builds the same Firefox extension (the build workflow does this too) |
| `npm run user:password` | reset a forgotten password (any user; others can also get a reset link from the admin) |
| `npm run generate-key -w server` | print a new random `ENCRYPTION_KEY` |

The development database lives in the `snaffle-data` Docker volume (not in this folder: SQLite
locking is unreliable through Docker Desktop's file sharing). Inspect it with
`docker compose exec app sh` then `ls /data`.

## Database changes

Migrations live in `server/src/db.ts` (accounts) and `server/src/userdata.ts` (each user's
data). Never edit a released one; append a new one. Changes must be **additive and
non-breaking**: a newer database has to keep working with the previous release, so people can
roll back. Add tables, or columns with defaults; don't rename, drop or repurpose anything. A change
that can't follow this needs clear written guidance (release notes and the Upgrading section) on
how to handle it before it ships.

## Regression tests

The page capture suite clips fixture pages with the real extension and checks what the server
saved. Run it before releasing, and add a test with each capture fix:

```bash
scripts/dev.sh regression
```

See [e2e/README.md](e2e/README.md) for what each test covers and how to add one.

## Release notes

Each release gets notes written for people using it (what's new, fixes, what it needs), at the
top of [CHANGELOG.md](CHANGELOG.md) under `## Server 1.2.3 (date)` then `` Tag `server-v1.2.3`. ``.
A server release takes its notes from there (it fails if there are none); for an extension
release, apply them after CI publishes it with `gh release edit <tag> --notes-file <file>`. GitHub's Releases page sorts by tag
name rather than date, so the workflow keeps only the three newest releases of each kind there;
CHANGELOG.md has them all.
