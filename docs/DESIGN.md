# Snaffle design system

One look for the website and the browser extension. The code is the design system; the design
(on claude.ai) is where it is previewed and changed.

- **The design:** https://claude.ai/artifact/TcGjYnPCvgBQdfiprHjwC5 (private to the owner)
- **Last synced copy of the design:** `design/canvas/project/` (one `.dc.html` file per artboard, plus
  `canvas.json` for the layout). Git shows what changed in the design since the last sync.

## Where it lives in code

| What | File |
|---|---|
| Colours (light and dark), type, buttons, fields, status messages, badges, logo, folder tiles, chips, folder dropdown, look picker | `server/static/snaffle.css` (shared: the extension imports it) |
| Website page layout | `server/static/app.css` |
| Extension layout (popup, settings) | `extension/assets/ui.css` |
| Export (print / Save as PDF): clip details header, readable text | `server/static/print.css` (always light; also used inside the saved page's shadow root) |
| Website components: `Icon`, `Logo`, `Tile`, `FolderChip`, `FolderSelect`, `FolderPicker`, `LookPicker`, `ItemRow` | `server/src/views/components.tsx` |
| Website behaviour: folder dropdown, Choose folders, look picker, popovers | `server/static/app.js` |
| Extension folder field (chips in the field, type to find or make one, suggestions) | `extension/utils/folderField.ts` |
| Icons (Lucide), folder colours | `server/src/shared/icons.ts` |

## Rules for new UI

- **Colours only through tokens** (`var(--accent)`, `var(--muted)`, …). Never a raw hex in a page
  or component. Dark mode comes from the token overrides in `snaffle.css`, never per component.
- **Accent means "act".** One `.primary` button per view. Secondary actions: plain `button`;
  destructive or minor: `.quiet` or `.danger`; inline: `.link`. Compact: `.small`.
- **Reuse before adding.** Folder anywhere: `Tile`, `FolderChip`, `FolderSelect` (one folder, menus),
  `FolderPicker` (choosing an item's folders). Messages:
  `.status` / `.flash` with `ok`, `info`, `error`, `warn`. Counts and labels: `.badge`.
- **New shared pieces go in `snaffle.css`** (and `components.tsx` for website markup), and get a
  place on the design's Design system artboard. Page-only layout goes in `app.css` or `ui.css`.
- **Icons** come from `icons.ts`, always beside a text label, in the current text colour (folder
  tiles aside). Icon-only buttons need an `aria-label`.
- **Spacing and shape:** gaps of 4, 6, 8, 10, 14, 20 px; radii `--radius-sm` (4), `--radius`
  (6, fields and buttons), `--radius-lg` (12), pills 999px. Fields and buttons are `--control-h` tall: 40 px, 30 px in
  the extension popup (set on `body.popup`). Popup 380 px wide, 12 px padding and
  10 px between controls; the popup's type is 13 px (12 px small text, 15 px brand), fields 30 px,
  the Clip button 32 px, and the note a fixed 104 px that can't be resized. Field and button
  borders `--control-line`; card borders `--line`.
- **Whole pixels only** for font sizes: half sizes (13.5 px) render unevenly on some screens.
- **Accessible as built:** real `button`, `a href`, `label` + `input`. Text at least 4.5:1 against
  its background in both light and dark. Focus ring: 2 px accent, 2 px offset (set globally).
- **Words:** plain and short. It's a *folder* (not tag or theme), a *clip* or a *note*. Text the
  person typed goes after a colon, not in quotes: "New folder: Garage".

## Working with the design

Changes are usually described in words: in the Claude Code session, or as a comment on the
design sent to Claude. Edits made directly in the design (by hand or in its own chat) are fine too.

**Pull: design → code.** In Claude Code, "pull the design" (or one artboard, e.g. "pull the popup"):

1. Download the artboards with the artifacts `read_file` tool (`paths`, so they are saved to disk
   rather than read into the conversation), and copy them over `design/canvas/project/`.
2. `git diff design/canvas` shows only what changed. Put each change into the code (tokens and
   rules in the CSS files above, markup in the views), not as inline styles.
3. Commit the code change and the updated `design/canvas/` copy together.

**Push: code → design.** When a code change alters something an artboard shows, edit it in
`design/canvas/project/` to match and publish just that file (`publish_files`, mode `patch`), so
the design never shows something the app no longer has.

Use the width: lay an artboard's parts out in columns rather than making it ever taller, and place
new artboards beside others in a row where there's room, not always at the bottom.

| Artboard | Shows |
|---|---|
| `Main.dc.html` | The design system: tokens, type, buttons, fields, tiles, icons |
| `PopupCompact.dc.html` | Extension popup, compact (built): 13 px type, the folder field with suggestions, the already-clipped band and progress while clipping |
| `Options.dc.html` | Extension settings: servers |
| `WebLibrary.dc.html` | Website library: sidebar, folders (its list is older; see below). New folder… opens the folder dialog (FolderPicker) near the top, beside the sidebar |
| `LibraryOptionD.dc.html` | Website library list and search results: rows, pages, selection bar, phone |
| `WebClip.dc.html` | Website: a saved clip |
| `HeroOptions.dc.html` | Website: library rows with the clip's main picture (option A, built) |
| `ClipOptions.dc.html` | Website: the library's reading pane (a clip beside the list) |
| `WebSignIn.dc.html` | Website: sign in |
| `FolderSelect.dc.html` | Component: folder dropdown (used inside other artboards) |
| `FolderPicker.dc.html` | Component: the folder dialog as New folder (Edit folder is the same, filled in, with Save) |
| `MultiFolder.dc.html` | Several folders per item (chosen): chips with a tick-box menu, rows with two folders and "+N", selection bar |
| `FolderHeading.dc.html` | Website: a folder in the library: its heading, Edit folder popover and delete (desktop), bottom sheet (phone); replaces the Folders page (heading and Edit folder since moved: see HeaderToolbar) |
| `ScrollLayout.dc.html` | Website: library that fits the window (built): only the list scrolls, pager as its footer, 15 per page; in the reading pane only the saved page scrolls; a splitter between the list and the pane (a narrow pane shows Open as page and Export PDF as icons) |
| `HeaderToolbar.dc.html` | Website: library controls in the top bar (built): folder heading, search and Reading pane beside the logo, lined up with the sidebar and list; a folder's ⋮ menu in the sidebar and its Edit folder dialog; folders as icons; window widths to try |
| `NoteEditor.dc.html` | Website: a note being edited (markdown source, Add picture, a dropped picture uploading, the error line) and read (formatted, with pictures) |
| `NoteWysiwyg.dc.html` | Website: editing a note formatted (WYSIWYG): formatting bar, line handle and / menu, picture with caption and resize, upload box, table, Link in the / menu, Formatted / Markdown switch in the band |
| `NoteDraft.dc.html` | Website: unsaved changes kept as a draft (built): the line when they come back, the note saved elsewhere since (Saved / Mine, Keep mine, Save mine as a new note, Discard mine), the Draft badge on list rows |
| `NotePdf.dc.html` | Website: PDFs in a note, and a clipped PDF tab (built): chips in the text, PDF panel with a switch, Open and Download, dropping one while editing, phone and iPad, a clipped PDF tab |
| `EvernoteImport.dc.html` | Website: import from Evernote (built): New note split button and its menu, import page (files, where to put them, tags as a line in each note), while importing, done with notes to look at |
| `Storage.dc.html` | Website: the top bar's Tools menu (Storage, Settings, Admin) and Storage (built): items by what deleting them frees, or oldest first; selection bar with what the ticked items free; delete confirm; phone |
| `EmailIn.dc.html` | Website: Settings → Email in (built): the section switched on, the status line in each state, Test connection, and the note an email becomes |
