# Page capture regression suite

Checks that clipping keeps working the way the fixes in Extension 0.3.3 and later made it work.
Each test opens a fixture page, clips it with the real extension, and checks the saved copy that
the website serves back.

## Run it

```sh
scripts/dev.sh regression                      # macOS / Linux
.\scripts\dev.ps1 regression                   # Windows
scripts/dev.sh regression tests/fonts.spec.ts  # one file
scripts/dev.sh regression --update-snapshots   # after a deliberate change to how pages look
```

It runs in its own container (`e2e` in `docker-compose.yml`, image `.devcontainer/e2e.Dockerfile`)
with headless Chromium. It builds the extension first. The first run builds the image, which
takes a few minutes.

A report of the last run is in `e2e/report/index.html`. Failed tests leave screenshots and
traces in `e2e/results/`.

## How it works

- **Server:** global setup starts a throwaway Snaffle server on port 8799, with its own data
  folder (deleted afterwards), a test account and an API token. Your dev server and its data
  aren't touched.
- **Pages:** fixture pages in `fixtures/` are served on `http://localhost:4400` (the site) and
  `http://127.0.0.1:4401` (its "CDN": another origin, with CORS headers). Images and fonts are made
  on the fly under `/gen/` (see `support/fixture-server.ts`), so the repo holds no binary files.
  The server also counts downloads (`/__requests?path=...`), to check what the extension fetched.
- **Clipping:** Chromium loads the built extension (`extension/.output/chrome-mv3`). The `clip`
  fixture (`support/snaffle.ts`) opens a page, sends the same "clip" message the popup sends, then
  opens the saved copy as the website serves it (sandboxed, scripts off).
- **Screenshots:** a few tests compare the saved copy with a stored picture in
  `tests/__screenshots__/`. Those are made in the container, so they match its fonts.

## What's covered

| Test file | Behaviour | Since |
|---|---|---|
| `images.spec.ts` | Images kept at the size shown; images never seen in the saved copy (other carousel slides, hidden, closed lightboxes and pop-ups) replaced by a same-size empty stand-in, while a scrolling row keeps its images; images not loaded yet sized by their box; large PNG photos kept as JPEG (WebP if transparent; in Safari, flattened onto the colour behind them); lazy-loaded images (`data-src`, lazysizes); `onerror` handlers can't swap archived images; other extensions' addresses removed; only CSS images the page shows; the 10 MB budget (nearest images first, rest listed as missing, nothing downloaded that won't fit) | 0.3.3–0.3.4, 0.3.8–0.3.11 |
| `fonts.spec.ts` | Only loaded font files kept; one usable format when the loaded-files list is full; a font the page is using kept even when that list has lost it; archived fonts load in the saved page (CORS) | 0.3.4–0.3.5, 0.4.2, Server 0.2.3 |
| `components.spec.ts` | Open and closed shadow roots; shared and repeated styles stored once, each with its own address; depth limit; far-off components; SVG in shadow roots | 0.3.4–0.3.5 |
| `scroll.spec.ts` | "Where you were": only when scrolled, links to a block that exists, stays on the page | 0.3.5–0.3.6 |
| `pages.spec.ts` | Endless feeds (kept, or dropped as you scroll); a shop page with a component-built menu; the clip page's scaled preview | 0.3.5 |
| `popup.spec.ts` | No clipping offered on your own Snaffle server. Choose folders: the list opens upwards and the button never moves, fits a short popup with "New folder…" in view, a tick box keeps it open, a name closes it, × takes a folder off, "New folder…" creates and chooses one; clipping a page again starts in its latest clip's folders, with "+N" in "already clipped"; Clip page's arrow menu (Escape and a click elsewhere close it) and Clip bookmark, which saves the address without the page | 0.3.x, 0.4, 0.6 |
| `folders.spec.ts` | Several folders per item on the website: rows with two folders and "+N"; Choose folders on the clip page (saves when the list closes, × saves at once); the selection bar's Add to folder (and "New folder…") and Remove from folder (only folders the ticked items are in, "1 of 2"); deleting a folder from its ⋮ menu keeps its items in their other folders or "No folder"; editing from the menu comes back to the same page and the top bar shows the new description; New folder… opens the same dialog, all in the window with 40 folders, and goes to the new folder; no Folders page | Server 0.3, 0.3.3 |
| `library-layout.spec.ts` | The library fits a wide window: 15 a page, the page doesn't scroll but the list does, search and pager stay in view; in the reading pane only the saved text scrolls, and Next / Previous carry on to the next or previous page; a phone scrolls the whole page; switching the pane moves neither the top bar nor the list; the sidebar shrinks to folder icons and stays that way | Server 0.3.2, 0.3.3 |
| `drafts.spec.ts` | Unsaved changes kept as a draft: a note edited in the reading pane survives opening another (Draft badge on its row), comes back with its line, Discard drops it; saved elsewhere since: Saved / Mine and Save mine as a new note; a clip's note on its own page comes back after leaving, and Save ends the draft | Server 0.7.3 |
| `search.spec.ts` | A search match a few lines down the saved text (a list) is highlighted within the two lines a row shows | Server 0.3.3 |
| `carousel.spec.ts` | Carousels that scroll a box are saved showing their first photo, even when swiped along; loop carousels too, whether they copy one slide or the whole set, with a video among them whose copies are empty; a scrolled box that isn't a carousel stays where it was | 0.3.x, 0.6.2 |
| `hero.spec.ts` | The main picture for the library: the product photo, not a logo, banner or image far down; an article's lead photo; a small copy when large. A canvas (360° viewer) kept as a stored, shrunk picture at the size and shape shown, and able to be the main picture (0.3.12) | 0.3.10 |
| `site.spec.ts` | The website over plain HTTP at a network address, not localhost (a NAS at `http://nas:8787`): form posts carry the real `Origin` and sign-in answers, not "Forbidden" | Server 0.2.12 |
| `stylesheets.spec.ts` | Large stylesheets kept as files (text unchanged, order and `media` kept), their fonts and images loading from inside the file; the same stylesheet in two clips is one stored file (needs Server 0.2.9) | 0.3.12 |
| `timing.spec.ts` | **Time limit:** the page answers the background's "capture" message within `CAPTURE_ACK_MS` (2 s), however long its files take; the page itself follows in a separate message. Browsers drop answers held open too long (Safari: "no reply from the page"), so never make that answer wait for downloads | 0.3.11 |

## On pull requests

`.github/workflows/regression.yml` runs the suite on pull requests that change `extension/`,
`e2e/` or the e2e image, in the same image (cached). If it fails, the report and failure
screenshots are attached to the run as `regression-report`.

## Adding a case

1. Add a page to `fixtures/` that reproduces the behaviour with as little as possible. Use the
   CDN origin for files a real site would load from elsewhere.
2. Add a test that clips it and checks the saved copy (`saved.page` for the rendered copy,
   `saved.html` for the stored markup, `saved.missing()` for what couldn't be archived).
3. Check it fails without the fix it protects, and passes with it.
