# Extension

Part of [ARCHITECTURE.md](../ARCHITECTURE.md). Built with WXT for Chrome, Edge, Firefox and Safari
(`extension/`). Entry points: `popup/`, `options/`, `background.ts` (the service worker),
`capture.content.ts`; the capture itself is `utils/capture.ts`. Building and releasing:
[DEVELOPMENT.md](../../DEVELOPMENT.md).

## Firefox

The Firefox manifest declares what the extension transmits, for Firefox's built-in data consent
prompt (AMO requires it of new add-ons): website content, browsing activity (the page's address
and title) and authentication info (the sign-in), all required, since sending them to your own
server is the whole point. Nothing optional, as there's no telemetry. The prompt exists from
Firefox 140 (142 on Android), so those are the minimum versions.

## Options

A list of servers, each with its own address, sign-in (username, password, device name) and
token. The first one keeps the storage keys from before there could be several, so old
sign-ins carry over. With more than one, the popup chooses where clips go.

## Popup

Opened from the toolbar button or Alt+Shift+S.
- **Server** chooser (with several servers); the server's name opens its website. If the active
  server isn't signed in, it offers the options page. Clipping Snaffle's own website is refused.
- **Title** (editable; the cursor starts in the note, since the title is almost always right).
- **Note**: a fixed height (not resizable).
- **Folder field** (`utils/folderField.ts`): the chosen folders are chips inside it. Focusing it
  opens a list upwards over the note (only as tall as the room above, since a popup can't grow
  upwards), in whole rows: folders latest used first. Typing filters the list; a name no folder
  has adds a pinned "New folder: name" row, highlighted when nothing else matches.
  Clicking a row adds or takes off that folder and keeps the list open; ↑/↓ and Enter do the
  same from the keyboard; Backspace in the empty field takes off the last chip; Escape closes
  the list; × on a chip takes it off. **Suggested**, under the field: up to 4 folders, those with
  the most clips from this site first, then the latest used (servers from 0.5.0; none before).
  Starts with the folders last used; clipping a page again starts in the folders its latest clip
  is in. Servers before 0.3 keep one folder per clip: choosing one replaces the other.
- **"Already clipped"**: if this page was clipped before, says when (and how many times), with a
  link to open it, and its first folder then "+N". Clipping again saves a new copy.
- **Clip page**, a split button (`.split-button` in `snaffle.css`). A progress bar follows reading,
  downloading and uploading. Its arrow opens a menu upwards (over the folder field; Escape or a
  click elsewhere closes it) with **Clip bookmark**: the tab's address, title, note, folders and
  its own site icon (`favIconUrl`, if a picture of 512 KB at most), without reading the page. It
  works with every server version (a clip with no page) and on PDF tabs (the address only).
- **Large files**: if any file is still over 5 MB after shrinking, the popup lists them with a
  thumbnail and size, unticked; only ticked ones are kept. Closing the popup leaves them out.
  Rare in practice, since images are shrunk first (see below).

The clip runs in the background worker, so it finishes if the popup closes; the toolbar badge
shows the result.

## PDFs

A tab showing a PDF (the page's `document.contentType`; where no script may run, as in
Firefox's PDF viewer, the address's first bytes) is clipped as the PDF itself: the background
worker downloads it (with the site's cookies, up to 50 MB) and sends it as the clip's one file,
named by `meta.pdf`, with no snapshot. Only servers listing the `pdf-clips` feature take it; older
ones get a message to update. PDFs opened from the computer (`file:`) can't be clipped: the popup
says to drag them into a note on the website.

## Capture

Runs in the page on demand (`activeTab` + `scripting`):
- **Text**: Readability on a copy of the page, for title, byline, excerpt and searchable text.
- **Snapshot**: clones the DOM; removes scripts, event handlers, frames, `<base>` and files
  other extensions added; makes addresses absolute; fixes lazy-loaded images; keeps
  scrolled elements where they were. A carousel shows its first slide, past any copies a loop
  carousel put before it (some copy the whole set, and leave a video's copy empty). Stylesheets
  are inlined; one over 2 KB is stored as a file instead (when the server supports it), so the
  same stylesheet in many clips is stored once.
- **Web components** are saved as declarative shadow DOM (`<template shadowrootmode>`), except
  those more than 3 screens away. Stylesheets shared by many components are archived once.
  Snaffle never scrolls: an endless feed is saved as far as it had loaded.
- **Files** (images, fonts, backgrounds, video posters) are downloaded by the background worker,
  which isn't bound by the page's CORS rules, and uploaded with the clip as separate parts.
  Fonts the page didn't use aren't kept: a font is in use if its file is in the browser's list of
  files the page loaded, or its face (family, weight, style, alphabet) is one the page has loaded
  (`document.fonts`; some sites clear that list). Video, audio and embedded frames aren't archived.
- **Budget**: clips are for what's on screen plus a little either side. Stylesheets and fonts
  come first, then images nearest the screen first, up to 10 MB per clip; 50 MB per file at
  most. Large files the user ticks come on top. Anything left out is recorded on the clip with
  the reason.
- **Image shrinking**: each image is kept at the size it's shown at, twice over for sharp screens
  and print (at least 320 px); images the copy can't show (other carousel slides, hidden tabs)
  get a 480 px copy. JPEG, PNG, WebP and AVIF are shrunk; animated ones aren't. PNGs over 100 KB
  are re-saved as JPEG (or WebP if transparent; Safari: JPEG on the colour behind) when that at
  least halves them, so photos shrink and graphics stay PNG.
- **Main picture**: the product photo or lead image: large, near the top, in the page's content;
  a carousel's shown slide and the page's `og:image` count for more; logos, banners and anything
  in the header, navigation or footer don't. Uploaded as is, or as a 160 px copy if over 100 KB
  (the library shows it small).
- **Site icon**: the best of the page's declared icons (largest), the Apple touch icon, then
  `/favicon.ico`; archived with the clip.
