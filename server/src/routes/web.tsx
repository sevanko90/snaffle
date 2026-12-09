import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import type { Env } from '../auth/middleware.ts';
import {
  checkCredentials,
  deleteApiToken,
  deleteOtherSessions,
  listApiTokens,
  setPassword,
} from '../auth/users.ts';
import { deletePasskey, finishRegistration, listPasskeys, startRegistration } from '../auth/passkeys.ts';
import {
  countAll,
  countUnfiled,
  createNote,
  deleteItems,
  getItem,
  itemAssetStats,
  itemHasAsset,
  addToFolder,
  itemFolders,
  linkAssetToNote,
  noteAssetIds,
  removeFromFolder,
  searchItems,
  setItemFolders,
  updateItem,
  type ItemKind,
  type FolderFilter,
} from '../store/items.ts';
import { createFolder, deleteFolder, findFolderByName, folderDeleteStats, getFolder, listFolders, matchFolders, updateFolder } from '../store/folders.ts';
import { stream } from 'hono/streaming';
import { ENEX_MAX_MB, importEnex } from '../import/enex.ts';
import { readPage } from '../store/pages.ts';
import { holdUnsavedAsset, noteFiles, pictureSize, readAsset, saveAsset, setPdfText, setPictureSize, sweepUnsavedAssets } from '../store/assets.ts';
import { isPdf, pdfText } from '../pdftext.ts';
import { NOTE_PDF_MB, NOTE_PICTURE_MB, pdfName, pictureType } from '../notefiles.ts';
import { bodyLimit } from 'hono/body-limit';
import { keySource, PRINT_LINK_SECONDS, printLinkToken, printLinkValid } from '../crypto.ts';
import { config } from '../config.ts';
import { ClipDetails, ClipView, FolderDialog, PaneEmpty, ListCount, FoldersNav, PrintToolbar, HomePage, ImportPage, ItemPage, NewNotePage, PrintPage, Results, SettingsPage } from '../views/pages.tsx';
import { STATIC } from '../static.ts';
import { passkeysAvailable } from './auth.tsx';
import { form, isHtmx, parseId, parseFolderId, safeNext } from './helpers.ts';
import { getUser } from '../auth/users.ts';
import { current, runAs } from '../userdata.ts';

export const webRoutes = new Hono<Env>();

/**
 * The files of a "page as saved" export, mounted before the login check. The export runs one
 * script (ours), so it can't also be same-origin, and its requests carry no cookie: instead its
 * addresses carry a signature for that one item that lasts an hour (crypto.ts printLinkToken).
 * Every other file needs the session (see the /u/:uid/items/:id/asset route below).
 */
export const assetRoutes = new Hono<Env>();

const PAGE_SIZE = 15;

// --- search / browse -------------------------------------------------------------------------

function listParams(query: Record<string, string>) {
  const q = (query.q ?? '').trim();
  const raw = query.folder;
  const folderParam = raw === 'none' ? 'none' : parseId(raw) ? String(parseId(raw)) : '';
  const folder: FolderFilter = folderParam === 'none' ? null : folderParam ? Number(folderParam) : undefined;
  const kind = (['clip', 'note'] as const).includes(query.kind as ItemKind) ? (query.kind as ItemKind) : undefined;
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  return { q, folderParam, folder, kind, page };
}

/** The library address for one page of the current list (same search, folder and type). */
function pageHref(p: ReturnType<typeof listParams>) {
  return (page: number) => {
    const s = new URLSearchParams();
    if (p.q) s.set('q', p.q);
    if (p.folderParam) s.set('folder', p.folderParam);
    if (p.kind) s.set('kind', p.kind);
    if (page > 1) s.set('page', String(page));
    const qs = s.toString();
    return qs ? `/?${qs}` : '/';
  };
}

webRoutes.get('/', (c) => {
  const p = listParams(c.req.query());
  const folders = listFolders();
  const find = (page: number) =>
    searchItems({ query: p.q, folder: p.folder, kind: p.kind, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  let result = find(p.page);
  // Past the last page (after deleting, say): show the last one.
  const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  if (p.page > lastPage) {
    p.page = lastPage;
    result = find(p.page);
  }
  const list = { items: result.items, matching: result.total, page: p.page, pageSize: PAGE_SIZE, pageHref: pageHref(p) };
  // Folders matching the search get their own row above the results (not the current folder).
  const matchedFolders = matchFolders(p.q, folders).filter((t) => t.id !== p.folder);
  if (isHtmx(c))
    return c.html(
      <>
        <ListCount query={p.q} matching={list.matching} />
        <FoldersNav folders={folders} total={countAll()} unfiled={countUnfiled()} query={p.q} folderParam={p.folderParam} />
        <Results matchedFolders={matchedFolders} query={p.q} {...list} />
      </>,
    );

  const open = typeof p.folder === 'number' ? getFolder(p.folder) : undefined;
  const heading = p.folder === null ? 'No folder' : open?.name ?? (p.q ? 'Search results' : 'Everything');
  const error = c.req.query('error') === 'name-taken' ? 'Another folder already has that name.' : undefined;
  return c.html(
    <HomePage
      user={c.var.user}
      folders={folders}
      total={countAll()}
      unfiled={countUnfiled()}
      query={p.q}
      folderParam={p.folderParam}
      kind={p.kind ?? ''}
      heading={heading}
      openFolder={open}
      error={error}
      matchedFolders={matchedFolders}
      {...list}
    />,
  );
});

/** The selection bar: add the ticked clips and notes to a folder, take them out of one, or delete them. */
webRoutes.post('/items/bulk', async (c) => {
  const body = await c.req.parseBody({ all: true });
  const raw = body.ids;
  const ids = (Array.isArray(raw) ? raw : [raw]).map((v) => (typeof v === 'string' ? parseId(v) : null)).filter((n): n is number => !!n);
  const action = typeof body.action === 'string' ? body.action : '';
  if (ids.length && action === 'delete') deleteItems(ids);
  else if (ids.length && action === 'add') {
    const name = typeof body.new_folder === 'string' ? body.new_folder.trim().slice(0, 120) : '';
    const folder = body.add_folder === 'new' ? (name ? createFolder(name).id : null) : parseFolderId(body.add_folder);
    if (folder) addToFolder(ids, folder);
  } else if (ids.length && action === 'remove') {
    const folder = parseFolderId(body.remove_folder);
    if (folder) removeFromFolder(ids, folder);
  }
  return c.redirect(safeNext(typeof body.back === 'string' ? body.back : '/'));
});

// --- items -----------------------------------------------------------------------------------

/** Export: the clip's details and its text, ready to print or save as PDF. */
webRoutes.get('/items/:id/print', (c) => {
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  if (!item) return c.notFound();
  return c.html(
    <PrintPage
      item={item}
      folders={itemFolders(item.id)}
      savedPageUrl={item.kind === 'clip' && item.page_file ? `/u/${c.var.user.id}/items/${item.id}/page?print` : null}
      assetBase={`/u/${c.var.user.id}/items/${item.id}/`}
      files={item.kind === 'note' ? noteFiles(noteAssetIds(item.note)) : undefined}
    />,
  );
});

/** The clip's site icon and main picture, for the library and the clip page. Archived files:
 * untrusted, so served with the same headers as the saved page's files. */
for (const [path, column] of [['icon', 'icon_asset'], ['hero', 'hero_asset']] as const) {
  webRoutes.get(`/items/:id/${path}`, (c) => {
    const item = getItem(parseId(c.req.param('id')) ?? 0);
    const id = item?.[column];
    const asset = id ? readAsset(id) : null;
    if (!asset || !/^image\//.test(asset.mime) || !SAFE_TYPES.test(asset.mime)) return c.notFound();
    c.header('Content-Type', asset.mime);
    c.header('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
    return c.body(new Uint8Array(asset.content));
  });
}

webRoutes.get('/items/:id', (c) => {
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  if (!item) return c.notFound();
  const props = {
    user: c.var.user,
    item,
    folders: listFolders(),
    itemFolders: itemFolders(item.id),
    archived: itemAssetStats(item.id),
    view: c.req.query('view'),
    message: c.req.query('saved') ? 'Saved.' : undefined,
    files: item.kind === 'note' ? noteFiles(noteAssetIds(item.note)) : item.pdf_asset ? noteFiles([item.pdf_asset]) : undefined,
    pdf: c.req.query('pdf'),
  };
  // The library's reading pane asks for the clip alone (also after a save, which redirects here).
  if (c.req.header('HX-Target') === 'pane') return c.html(<ClipView {...props} pane />);
  return c.html(<ItemPage {...props} />);
});

webRoutes.post('/items/:id', async (c) => {
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  if (!item) return c.notFound();
  const body = await c.req.parseBody({ all: true });
  const f = flat(body);
  // The title field wraps, so a pasted title can bring line breaks: keep it on one line.
  const title = (f.title ?? '').replace(/\s+/g, ' ').trim() || item.title;
  updateItem(item.id, { title, note: f.note ?? '' });
  if (f.folders_sent) setItemFolders(item.id, chosenFolders(body));
  return c.redirect(`/items/${item.id}?saved=1`);
});

webRoutes.post('/items/:id/delete', (c) => {
  const id = parseId(c.req.param('id'));
  if (!id) return c.notFound();
  const folderId = itemFolders(id)[0]?.id;
  deleteItems([id]);
  if (c.req.header('HX-Target') === 'pane') return c.html(<PaneEmpty />);
  if (isHtmx(c)) return c.html('');
  return c.redirect(folderId ? `/?folder=${folderId}` : '/');
});

/** The one script the "page as saved" export may run (pinned by its hash in the page's policy):
 * the details header's print button, and opening the print dialog once the page has loaded. */
const PRINT_SCRIPT =
  "(()=>{const b=document.querySelector('snaffle-print-bar')?.shadowRoot?.querySelector('[data-print]');" +
  "b?.addEventListener('click',()=>print());addEventListener('load',()=>setTimeout(print,100),{once:true});})();";
const PRINT_SCRIPT_HASH = `'sha256-${createHash('sha256').update(PRINT_SCRIPT).digest('base64')}'`;

/**
 * The saved snapshot. Untrusted HTML: sandboxed so nothing in it runs as this site. Served
 * under the owner's id so the page's relative "asset/<id>" addresses resolve to the archived
 * files route above. Only the owner can open it.
 */
webRoutes.get('/u/:uid/items/:id/page', async (c) => {
  if (parseId(c.req.param('uid')) !== c.var.user.id) return c.notFound();
  const item = getItem(parseId(c.req.param('id')) ?? 0);
  const html = item?.page_file ? readPage(item.page_file) : null;
  if (!item || !html) return c.notFound();
  // Export ("page as saved"): the clip's details on top, in their own shadow root so the page's
  // styles can't reach them. The page may run one script, ours (see PRINT_SCRIPT): anything the
  // snapshot contains still can't run, and the sandbox keeps it away from this site. Running a
  // script means it can't be same-origin, so its files load through a signed address (an hour).
  const printing = c.req.query('print') !== undefined;
  const signedBase = printing
    ? `/u/${c.var.user.id}/items/${item.id}/p/${printLinkToken(current().keys.linkKey, item.id)}/`
    : null;
  let withBase = html.replace(
    /<head(\s[^>]*)?>/i,
    (m) => `${m}<base${signedBase ? ` href="${signedBase}"` : ''} target="_blank">`,
  );
  if (printing) {
    const details = await (
      <ClipDetails
        item={item}
        folders={itemFolders(item.id)}
        iconSrc={item.icon_asset ? `${signedBase}asset/${item.icon_asset}` : null}
      />
    ).toString();
    const bar = await (<PrintToolbar itemId={item.id} current="saved" savedUrl={c.req.path + '?print'} />).toString();
    const css = `<style>${STATIC['print.css']!.body}</style>`;
    const header =
      `<snaffle-print-bar><template shadowrootmode="open">${css}${bar}</template></snaffle-print-bar>` +
      `<snaffle-clip-details style="display:block"><template shadowrootmode="open">${css}` +
      `<div style="padding:24px 24px 0;background:#fff">${details}</div></template></snaffle-clip-details>` +
      `<script>${PRINT_SCRIPT}</script>`;
    withBase = /<body(\s[^>]*)?>/i.test(withBase)
      ? withBase.replace(/<body(\s[^>]*)?>/i, (m) => m + header)
      : header + withBase;
  }
  c.header(
    'Content-Security-Policy',
    [
      // Never scripts and same-origin together. Viewing: same-origin, no scripts (so its file
      // requests carry the cookie). Export: our one script, no origin.
      `sandbox allow-popups allow-popups-to-escape-sandbox${printing ? ' allow-scripts allow-modals' : ' allow-same-origin'}`,
      "default-src 'none'",
      ...(printing ? [`script-src ${PRINT_SCRIPT_HASH}`] : []),
      // Only what was archived: nothing is loaded from the original site, so the page shows
      // exactly what was saved, and viewing it doesn't tell other sites anything.
      "img-src 'self' data: blob:",
      "style-src 'self' 'unsafe-inline' data:",
      "font-src 'self' data:",
      "media-src 'self' data:",
      "frame-ancestors 'self'",
    ].join('; '),
  );
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.html(withBase);
});

// text/css: stylesheets the extension archives for web components in the saved page.
const SAFE_TYPES = /^(text\/css|image\/(png|jpeg|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon|bmp)|font\/[\w-]+|application\/(font-woff2?|x-font-\w+|vnd\.ms-fontobject)|audio\/[\w.+-]+|video\/[\w.+-]+)$/;

/** One of an item's files (a saved page's archived file, or a picture in a note), if it's linked
 * to that item. Runs as the owner. */
function serveItemAsset(c: Context, itemId: number | null, assetId: string, { signed }: { signed: boolean }) {
  if (!itemId || !itemHasAsset(itemId, assetId)) return c.notFound();
  const asset = readAsset(assetId);
  if (!asset) return c.notFound();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  if (asset.mime === 'application/pdf' && isPdf(asset.content) && !signed) {
    // A note's PDF, for the browser's own viewer, which won't open under a sandbox. The viewer is
    // the browser's (its PDF scripting, if any, runs in the viewer's own sandbox, not as this
    // site); framed only by this site. ?name=<name> names it (the viewer's title and Save);
    // ?download=<name> saves it straight away.
    const download = c.req.query('download');
    const name = (download ?? c.req.query('name') ?? '').replace(/[\u0000-\u001f"\\/]/g, '').trim();
    c.header('Content-Type', 'application/pdf');
    c.header('Content-Security-Policy', "frame-ancestors 'self'");
    c.header('X-Frame-Options', 'SAMEORIGIN');
    if (name) c.header('Content-Disposition', `${download === undefined ? 'inline' : 'attachment'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
    return c.body(new Uint8Array(asset.content));
  }
  // Files are untrusted (an SVG can contain scripts): sandbox them, never sniff types.
  c.header('Content-Type', SAFE_TYPES.test(asset.mime) ? asset.mime : 'application/octet-stream');
  c.header('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  if (signed) {
    // The export has an opaque origin, so its font requests are cross-origin, and browsers only
    // use cross-origin fonts with this header. The signed address is what grants access.
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', `private, max-age=${PRINT_LINK_SECONDS}`);
  } else {
    // Content-addressed, so it never changes; private: only this browser keeps a copy.
    c.header('Cache-Control', 'private, max-age=31536000, immutable');
  }
  return c.body(new Uint8Array(asset.content));
}

/** A saved page's files and a note's pictures: the owner only, with their session. The saved
 * page's frame is same-origin (with scripts off), so its requests carry the cookie. */
webRoutes.get('/u/:uid/items/:id/asset/:assetId', (c) => {
  if (parseId(c.req.param('uid')) !== c.var.user.id) return c.notFound();
  return serveItemAsset(c, parseId(c.req.param('id')), c.req.param('assetId'), { signed: false });
});

/** The same files for the "page as saved" export, through its signed, hour-long address. */
assetRoutes.get('/u/:uid/items/:id/p/:token/asset/:assetId', (c) => {
  // The owner is part of the address: these requests carry no cookie to say who's asking.
  const owner = getUser(parseId(c.req.param('uid')) ?? 0);
  if (!owner || owner.disabled) return c.notFound();
  return runAs(owner.id, () => {
    const itemId = parseId(c.req.param('id'));
    if (!itemId || !printLinkValid(current().keys.linkKey, itemId, c.req.param('token'))) return c.notFound();
    return serveItemAsset(c, itemId, c.req.param('assetId'), { signed: true });
  });
});

// --- notes -----------------------------------------------------------------------------------

/**
 * A picture or PDF for a note, pasted, dropped or chosen while editing (app.js, editor.js).
 * Stored now and returned as its markdown; it belongs to the note once the note is saved with it
 * in (or at once, given the note being edited).
 */
webRoutes.post(
  '/assets',
  bodyLimit({
    maxSize: NOTE_PDF_MB * 1024 * 1024 + 64 * 1024,
    onError: (c) => c.json({ error: `Files can be up to ${NOTE_PDF_MB} MB (pictures ${NOTE_PICTURE_MB} MB).` }, 413),
  }),
  async (c) => {
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) return c.json({ error: 'No file was sent.' }, 400);
    const content = Buffer.from(await file.arrayBuffer());
    const itemId = parseId(String(body.item ?? ''));
    if (isPdf(content)) {
      // Read before storing: pdf.js gets a copy, and the words go in with the file.
      const { text, pages } = await pdfText(content);
      sweepUnsavedAssets();
      const id = saveAsset(content, 'application/pdf');
      setPdfText(id, text, pages);
      if (!itemId || !linkAssetToNote(itemId, id)) holdUnsavedAsset(id);
      const name = pdfName(file.name);
      return c.json({ id, name, markdown: `[${name}](asset/${id})` });
    }
    const mime = pictureType(content);
    if (!mime) return c.json({ error: 'Only pictures (PNG, JPEG, GIF, WebP) and PDFs can be added.' }, 415);
    if (content.length > NOTE_PICTURE_MB * 1024 * 1024) return c.json({ error: `Pictures can be up to ${NOTE_PICTURE_MB} MB.` }, 413);
    sweepUnsavedAssets();
    const id = saveAsset(content, mime);
    setPictureSize(id, pictureSize(content));
    // A note being edited: linked now, so the editor (and the page) can show it straight away.
    // Otherwise (the plain textarea on New note) it waits for the save.
    if (!itemId || !linkAssetToNote(itemId, id)) holdUnsavedAsset(id);
    // No description: a file name isn't one. The user can type it between the brackets.
    return c.json({ id, markdown: `![](asset/${id})` });
  },
);

// --- import ----------------------------------------------------------------------------------

webRoutes.get('/import', (c) => c.html(<ImportPage user={c.var.user} folders={listFolders()} />));

/**
 * One Evernote export, sent as the request body (import.js; several files are sent one after
 * another). It is read as it arrives, never stored whole, and the reply streams a line of JSON
 * after each note, then the result. Where the notes go is in the address: where=new&name=…,
 * where=existing&folders=1,2(&new_folder=…), or where=none.
 */
webRoutes.post('/import/enex', async (c) => {
  // Only this site's own script: a custom header can't be sent by another site without CORS.
  if (c.req.header('X-Snaffle-Import') !== '1') return c.json({ error: 'Bad request.' }, 400);
  const body = c.req.raw.body;
  if (!body) return c.json({ error: 'No file was sent.' }, 400);
  const q = (k: string) => c.req.query(k) ?? '';
  const userId = c.var.user.id;

  let folderIds: number[] = [];
  let made: { id: number; name: string } | null = null;
  const where = q('where');
  if (where === 'new') {
    const name = (q('name').trim() || q('file').replace(/\.enex$/i, '').trim() || 'Evernote').slice(0, 120);
    const existed = findFolderByName(name);
    const folder = createFolder(name);
    folderIds = [folder.id];
    if (!existed) made = { id: folder.id, name: folder.name };
  } else if (where === 'existing') {
    folderIds = chosenFolders({ folders: q('folders').split(',').filter(Boolean), new_folder: q('new_folder') });
  }
  const first = folderIds[0] ? getFolder(folderIds[0]) : undefined;

  return stream(c, (s) =>
    runAs(userId, async () => {
      const send = (o: object) => s.write(`${JSON.stringify(o)}\n`);
      let bytes = 0;
      let lastSent = 0;
      const max = ENEX_MAX_MB * 1024 * 1024;
      async function* counted() {
        for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
          bytes += chunk.length;
          if (bytes > max) throw new Error(`Files can be up to ${ENEX_MAX_MB} MB.`);
          yield chunk;
        }
      }
      let progress = { notes: 0, clips: 0 };
      try {
        const result = await importEnex(counted(), folderIds, (p) => {
          progress = p;
          const now = Date.now();
          if (now - lastSent > 250) {
            lastSent = now;
            void send({ bytes, ...p });
          }
        });
        if (made && result.notes + result.clips === 0) deleteFolder(made.id);
        await send({ done: true, ...result, folder: first && (result.notes + result.clips || !made) ? { id: first.id, name: first.name } : null });
      } catch (err) {
        const removed = !!made && progress.notes + progress.clips === 0;
        if (removed) deleteFolder(made!.id);
        await send({ error: err instanceof Error ? err.message : 'The import stopped.', ...progress, folder: first && !removed ? { id: first.id, name: first.name } : null });
      }
    }),
  );
});

webRoutes.get('/notes/new', (c) => {
  const folder = parseFolderId(c.req.query('folder'));
  return c.html(<NewNotePage user={c.var.user} folders={listFolders()} folderIds={folder ? [folder] : []} />);
});

webRoutes.post('/notes', async (c) => {
  const body = await c.req.parseBody({ all: true });
  const f = flat(body);
  // The editor on New note saves the note as soon as a picture is added, so the picture can
  // belong to it (and show): it asks for JSON, and an empty title becomes "Untitled note".
  if (c.req.header('Accept')?.includes('application/json')) {
    const id = createNote({ title: f.title ?? '', note: f.note ?? '', folderIds: chosenFolders(body) });
    return c.json({ id, url: `/items/${id}`, assetBase: `/u/${c.var.user.id}/items/${id}/` });
  }
  if (!(f.title ?? '').trim()) {
    const folderIds = (body.folders === undefined ? [] : [body.folders].flat()).map(parseFolderId).filter((n): n is number => !!n);
    return c.html(<NewNotePage user={c.var.user} folders={listFolders()} folderIds={folderIds} error="A title is required." />, 400);
  }
  const id = createNote({ title: f.title!, note: f.note ?? '', folderIds: chosenFolders(body) });
  return c.redirect(`/items/${id}`);
});

/** A form's single fields (the first value of each). */
function flat(body: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) {
    const first = Array.isArray(v) ? v[0] : v;
    if (typeof first === 'string') out[k] = first;
  }
  return out;
}

/** The folders ticked in a folder picker, plus one typed into its "New folder…" (created here). */
function chosenFolders(body: Record<string, unknown>): number[] {
  const ids = (body.folders === undefined ? [] : [body.folders].flat()).map(parseFolderId).filter((n): n is number => !!n);
  const name = flat(body).new_folder?.trim().slice(0, 120);
  if (name) ids.push(createFolder(name).id);
  return ids;
}

// --- folders ---------------------------------------------------------------------------------
// A folder is managed from its heading in the library; there's no page of folders.
webRoutes.get('/folders', (c) => c.redirect('/'));

webRoutes.post('/folders', async (c) => {
  const f = await form(c);
  if (!(f.name ?? '').trim()) return c.redirect('/');
  const folder = createFolder(f.name!, f.description ?? '', { color: f.color, icon: f.icon });
  return c.redirect(`/?folder=${folder.id}`);
});

/** The library page a folder's dialog was opened from (only a library address), else the folder. */
function backTo(back: string | undefined, fallback: string): URL {
  const base = 'http://snaffle';
  if (back && back.startsWith('/') && !back.startsWith('//')) {
    const url = new URL(back, base);
    if (url.origin === base && url.pathname === '/') return url;
  }
  return new URL(fallback, base);
}
const local = (url: URL) => url.pathname + url.search;

/** The Edit folder dialog, for a folder's menu in the sidebar (?delete: open on the question). */
webRoutes.get('/folders/:id/edit', (c) => {
  const id = parseId(c.req.param('id'));
  const folder = id ? getFolder(id) : undefined;
  if (!folder) return c.notFound();
  return c.html(<FolderDialog folder={folder} stats={folderDeleteStats(folder.id)} deleting={c.req.query('delete') !== undefined} />);
});

webRoutes.post('/folders/:id', async (c) => {
  const id = parseId(c.req.param('id'));
  if (!id || !getFolder(id)) return c.notFound();
  const f = await form(c);
  const back = backTo(f.back, `/?folder=${id}`);
  try {
    updateFolder(id, f.name ?? '', (f.description ?? '').replace(/\s+/g, ' '), { color: f.color, icon: f.icon });
  } catch {
    back.searchParams.set('error', 'name-taken');
  }
  return c.redirect(local(back));
});

webRoutes.post('/folders/:id/delete', async (c) => {
  const id = parseId(c.req.param('id'));
  if (id) deleteFolder(id);
  // Back where the menu was used, unless that was the folder itself.
  const back = backTo((await form(c)).back, '/');
  return c.redirect(back.searchParams.get('folder') === String(id) ? '/' : local(back));
});

// --- settings --------------------------------------------------------------------------------

function settings(c: { var: Env['Variables'] }, extra: { error?: string; message?: string } = {}) {
  const user = c.var.user;
  return (
    <SettingsPage
      user={user}
      passkeys={listPasskeys(user.id)}
      tokens={listApiTokens(user.id)}
      passkeysAvailable={passkeysAvailable()}
      pendingKey={keySource === 'generated' ? config.encryptionKey : null}
      {...extra}
    />
  );
}

webRoutes.get('/settings', (c) => {
  const message = c.req.query('welcome')
    ? 'Account created. Add a passkey below if you like, then install the browser extension and sign in to it.'
    : c.req.query('done')
      ? 'Done.'
      : undefined;
  return c.html(settings(c, { message }));
});

webRoutes.post('/settings/password', async (c) => {
  const f = await form(c);
  const user = c.var.user;
  if (!(await checkCredentials(user.username, f.current ?? ''))) {
    return c.html(settings(c, { error: 'Current password is wrong.' }), 400);
  }
  try {
    await setPassword(user.id, f.password ?? '');
  } catch (err) {
    return c.html(settings(c, { error: (err as Error).message }), 400);
  }
  deleteOtherSessions(user.id, c.var.sessionToken);
  return c.html(settings(c, { message: 'Password changed. Other browsers have been signed out.' }));
});

webRoutes.post('/settings/tokens/:id/delete', (c) => {
  const id = parseId(c.req.param('id'));
  if (id) deleteApiToken(c.var.user.id, id);
  return c.redirect('/settings?done=1');
});

webRoutes.post('/settings/passkeys/:id/delete', (c) => {
  deletePasskey(c.var.user.id, c.req.param('id'));
  return c.redirect('/settings?done=1');
});

webRoutes.post('/settings/passkeys/options', async (c) => {
  if (!passkeysAvailable()) return c.json({ error: 'Passkeys need HTTPS. Set PUBLIC_URL.' }, 400);
  return c.json(await startRegistration(c.var.user));
});

webRoutes.post('/settings/passkeys/verify', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { key?: string; response?: unknown; name?: string };
  try {
    await finishRegistration(c.var.user, body.key ?? '', body.response, body.name ?? '');
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});
