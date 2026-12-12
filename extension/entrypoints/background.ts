import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { api, ApiError, forgetSignIn, getActiveSlot, getSettings, saveSettings, serverError, type Slot } from '../utils/settings';
import {
  POPUP_PORT,
  type CapturedPage,
  type CaptureDone,
  type CaptureReply,
  type CaptureStarted,
  type ClipDecision,
  type ClipRequest,
  type ClipResult,
  type ClipProgress,
  type FetchRequest,
  type StoreCssRequest,
  type FetchResult,
  type LargeFile,
  type MissingAsset,
} from '../utils/messages';

const MB = 1024 * 1024;
/** Files above this are set aside, and the popup asks whether to include them. */
const LARGE_BYTES = 5 * MB;
const MAX_ASSET_BYTES = 50 * MB; // hard limit for one file, even when chosen
// All files archived automatically for one clip (large files you choose come on top). Clips are
// for what's on screen: the capture asks for images nearest the screen first, so past this it's
// the far-away ones that are left out.
const MAX_CLIP_BYTES = 10 * MB;

type Large = LargeFile & { blob?: Blob };

/** The clip in progress on a tab: files downloaded for upload, and large ones set aside. */
type Session = {
  files: { ref: string; url: string; mime: string; blob: Blob }[];
  large: Large[];
  refByUrl: Map<string, string>;
  missing: MissingAsset[];
  bytes: number;
  nextRef: number;
  /** Files asked for so far, and finished (archived or not), for the popup's progress bar. */
  asked: number;
  done: number;
  /** The server this clip goes to, fixed when it starts (dev builds can switch servers). */
  slot: Slot;
  /** Whether that server resolves the clip's files inside stylesheets sent as files (0.2.9+). */
  stylesheetFiles: Promise<boolean>;
};
const sessions = new Map<number, Session>();

/** Captured clips waiting for the user to choose which large files to include. */
type Pending = { req: ClipRequest; page: CapturedPage; session: Session };
const pending = new Map<number, Pending>();
/** Tabs whose popup is open: its port, to ask about large files and show progress. */
const openPopups = new Map<number, Browser.runtime.Port>();
const lastProgress = new Map<number, number>();

/** Tells the popup (if open) how the clip is getting on; file counts at most ~6 times a second. */
function progress(tabId: number, phase: ClipProgress['phase'], session: Session, force = false) {
  const port = openPopups.get(tabId);
  if (!port) return;
  const now = Date.now();
  if (!force && now - (lastProgress.get(tabId) ?? 0) < 150) return;
  lastProgress.set(tabId, now);
  const message: ClipProgress = { type: 'progress', phase, done: session.done, total: session.asked, bytes: session.bytes };
  try {
    port.postMessage(message);
  } catch {
    /* popup just closed */
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const msg = message as FetchRequest | StoreCssRequest | ClipRequest | ClipDecision;
    if ((msg as { type?: string })?.type === 'capture-done') {
      const tab = sender.tab?.id;
      if (tab !== undefined) captureWaits.get(tab)?.((message as CaptureDone).reply);
      return undefined;
    }
    if (msg?.type === 'store-css') {
      const session = sender.tab?.id !== undefined ? sessions.get(sender.tab.id) : undefined;
      if (!session) {
        sendResponse({ ok: false, error: 'no clip in progress' } satisfies FetchResult);
        return undefined;
      }
      session.stylesheetFiles.then((ok) => sendResponse(storeCss(msg.css, session, ok)));
      return true;
    }
    if (msg?.type === 'fetch-asset') {
      const session = sender.tab?.id !== undefined ? sessions.get(sender.tab.id) : undefined;
      if (!session) {
        sendResponse({ ok: false, error: 'no clip in progress' } satisfies FetchResult);
        return undefined;
      }
      const tabId = sender.tab!.id!;
      session.asked++;
      progress(tabId, 'files', session);
      fetchAsset(msg, session).then((result) => {
        session.done++;
        progress(tabId, 'files', session, session.done === session.asked);
        sendResponse(result);
      });
      return true; // async response
    }
    if (msg?.type === 'clip') {
      clip(msg).then(sendResponse);
      return true;
    }
    if (msg?.type === 'clip-decide') {
      const p = pending.get(msg.tabId);
      if (!p) {
        sendResponse({ ok: false, error: 'This clip is no longer waiting. Clip the page again.' } satisfies ClipResult);
        return undefined;
      }
      pending.delete(msg.tabId);
      finish(p.req, p.page, p.session, new Set(msg.include)).then(sendResponse);
      return true;
    }
    return undefined;
  });

  // The popup holds a port open while it's showing. If it closes while asking about large files,
  // save the clip without them rather than losing it.
  browser.runtime.onConnect.addListener((port) => {
    if (!port.name.startsWith(POPUP_PORT)) return;
    const tabId = Number(port.name.slice(POPUP_PORT.length));
    openPopups.set(tabId, port);
    port.onDisconnect.addListener(() => {
      openPopups.delete(tabId);
      const p = pending.get(tabId);
      if (p) {
        pending.delete(tabId);
        void finish(p.req, p.page, p.session, new Set());
      }
    });
  });
});

// --- asset fetch for the capture script -------------------------------------------------------

async function fetchAsset({ url, data, as, quiet, fit, matte }: FetchRequest, session: Session): Promise<FetchResult> {
  const fail = (reason: string): FetchResult => {
    if (!quiet) session.missing.push({ url, reason });
    return { ok: false, error: reason };
  };
  const canvas = !!data && as === 'asset' && /^data:image\/png;base64,/.test(data) && /^snaffle:canvas-\d+\.png$/.test(url);
  if (!canvas && !/^https?:/i.test(url)) return { ok: false, error: 'unsupported scheme' };
  const known = session.refByUrl.get(url);
  if (as === 'asset' && known) return { ok: true, value: `snaffle-asset:${known}` };
  // Full: don't download what can't be kept (stylesheets still are; they're needed and small).
  if (as === 'asset' && session.bytes >= MAX_CLIP_BYTES) return fail(`clip over ${MAX_CLIP_BYTES / MB} MB in total`);
  try {
    const res = canvas ? await fetch(data!) : await fetch(url, { credentials: 'include', cache: 'force-cache' });
    if (!res.ok) return fail(`the site returned HTTP ${res.status}`);
    const mime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim() || guessType(url);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (as === 'text') {
      if (declared > MAX_ASSET_BYTES) return fail(`larger than ${MAX_ASSET_BYTES / MB} MB`);
      return { ok: true, value: await res.text() };
    }
    // Size known up front and it won't fit: don't download it. (Large files are asked about
    // below instead; they come on top of the budget.)
    // (An image to be shrunk may fit once it is: those are downloaded.)
    if (!fit && declared && declared <= LARGE_BYTES && session.bytes + declared > MAX_CLIP_BYTES) {
      await res.body?.cancel().catch(() => {});
      return fail(`clip over ${MAX_CLIP_BYTES / MB} MB in total`);
    }
    const ref = String(session.nextRef++);
    session.refByUrl.set(url, ref);
    if (declared > LARGE_BYTES && !(fit && declared <= MAX_ASSET_BYTES)) {
      // Size known up front: don't download unless the user asks for it.
      await res.body?.cancel().catch(() => {});
      session.large.push({ ref, url, mime, bytes: declared });
      return { ok: true, value: `snaffle-asset:${ref}` };
    }
    let blob = await res.blob();
    let type = mime;
    if (fit) {
      const smaller = await shrinkImage(blob, mime, fit, matte);
      if (smaller) [blob, type] = [smaller, smaller.type];
    }
    if (type === 'image/png') {
      const repacked = await repackPng(blob, matte);
      if (repacked) [blob, type] = [repacked, repacked.type];
    }
    if (blob.size > LARGE_BYTES) {
      session.large.push({ ref, url, mime: type, bytes: blob.size, blob: blob.size <= MAX_ASSET_BYTES ? blob : undefined });
      return { ok: true, value: `snaffle-asset:${ref}` };
    }
    if (session.bytes + blob.size > MAX_CLIP_BYTES) {
      session.refByUrl.delete(url);
      return fail(`clip over ${MAX_CLIP_BYTES / MB} MB in total`);
    }
    session.bytes += blob.size;
    session.files.push({ ref, url, mime: type, blob });
    return { ok: true, value: `snaffle-asset:${ref}` };
  } catch (err) {
    return fail(`couldn't download (${errorText(err)})`);
  }
}

// --- shrinking images (see "image sizes" in utils/capture.ts) ------------------------------------

const SHRINKABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const QUALITY = 0.82;

/** Animated PNG or WebP: shrinking would keep only the first frame. */
async function animated(blob: Blob, mime: string): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
  const has = (tag: string) => {
    const t = Array.from(tag, (ch) => ch.charCodeAt(0));
    for (let i = 0; i + t.length <= head.length; i++) if (t.every((b, j) => head[i + j] === b)) return true;
    return false;
  };
  if (mime === 'image/png') return has('acTL');
  if (mime === 'image/webp') return has('ANIM');
  return mime === 'image/avif' && has('avis'); // an image sequence
}

/** PNGs smaller than this are left alone (icons, small graphics). */
const REPACK_FROM_BYTES = 100 * 1024;
/** Above this many pixels, don't look for transparency (too much memory). */
const OPAQUE_CHECK_PIXELS = 4_000_000;

/** Whether this browser can write WebP (Safari can't: it writes PNG instead). */
async function canWriteWebp(): Promise<boolean> {
  try {
    const canvas = new OffscreenCanvas(1, 1);
    canvas.getContext('2d'); // a canvas encodes only once it has a context
    return (await canvas.convertToBlob({ type: 'image/webp' })).type === 'image/webp';
  } catch {
    return false;
  }
}

function isOpaque(ctx: OffscreenCanvasRenderingContext2D, width: number, height: number): boolean {
  if (width * height > OPAQUE_CHECK_PIXELS) return false;
  const pixels = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) return false;
  return true;
}

/**
 * The format to keep an image drawn on `canvas` in, or null if there's no better one than PNG.
 * JPEG stays JPEG; otherwise WebP (keeps transparency), or where the browser can't write WebP:
 * JPEG if it's opaque, or flattened onto `matte` (the plain colour behind it on the page).
 */
async function photoFormat(
  canvas: OffscreenCanvas,
  ctx: OffscreenCanvasRenderingContext2D,
  mime: string,
  { matte, preferJpeg = false }: { matte?: string; preferJpeg?: boolean },
): Promise<'image/jpeg' | 'image/webp' | null> {
  if (mime === 'image/jpeg') return 'image/jpeg';
  const opaque = () => isOpaque(ctx, canvas.width, canvas.height);
  if (preferJpeg && opaque()) return 'image/jpeg';
  if (await canWriteWebp()) return 'image/webp';
  if (!preferJpeg && opaque()) return 'image/jpeg';
  if (matte && /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(matte)) {
    ctx.globalCompositeOperation = 'destination-over'; // paint the colour behind what's there
    ctx.fillStyle = matte;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    return 'image/jpeg';
  }
  return null;
}

/**
 * A large PNG at the same size in a photo format, or null to keep it. Sites often save photos as
 * PNG, several times larger than needed. JPEG if it has no transparency (every browser writes
 * JPEG), otherwise WebP, or in Safari (no WebP) JPEG on the colour behind it. Kept only if it's
 * at most half the size: photos shrink far more than that, while graphics (text, screenshots,
 * flat colours), which PNG suits and JPEG would smudge, don't, so they stay PNG.
 */
async function repackPng(blob: Blob, matte?: string): Promise<Blob | null> {
  if (blob.size < REPACK_FROM_BYTES || typeof OffscreenCanvas === 'undefined') return null;
  try {
    if (await animated(blob, 'image/png')) return null;
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return bitmap.close(), null;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const want = await photoFormat(canvas, ctx, 'image/png', { matte, preferJpeg: true });
    if (!want) return null; // only PNG possible: nothing to gain
    const out = await canvas.convertToBlob({ type: want, quality: QUALITY });
    if (out.type !== want || out.size > blob.size * 0.5) return null;
    return out;
  } catch {
    return null;
  }
}

/**
 * The image at most `fit` pixels on its longest side, or null to keep the original (already small
 * enough, animated, not a photo format, or the browser can't do it). Photos stay JPEG; others
 * become WebP, which keeps transparency (Safari: JPEG if opaque or flattened onto `matte`,
 * otherwise PNG). Kept only if clearly smaller.
 */
async function shrinkImage(blob: Blob, mime: string, fit: number, matte?: string): Promise<Blob | null> {
  if (!SHRINKABLE.has(mime) || typeof OffscreenCanvas === 'undefined') return null;
  try {
    if (await animated(blob, mime)) return null;
    const bitmap = await createImageBitmap(blob);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= fit) return bitmap.close(), null;
    const scale = fit / longest;
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const ctx = canvas.getContext('2d');
    if (!ctx) return bitmap.close(), null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const want = (await photoFormat(canvas, ctx, mime, { matte })) ?? 'image/png';
    const out = await canvas.convertToBlob({ type: want, quality: QUALITY });
    if (out.type !== want) return null;
    if (out.size > blob.size * 0.9) return null;
    return out;
  } catch {
    return null; // couldn't decode it here: keep the original
  }
}

/** The main picture for the library: the archived image itself, or a small copy when it's over
 * 100 KB (the library shows it at 64 px). A placeholder for the upload, or null. */
const HERO_COPY_BYTES = 100 * 1024;
const HERO_SIZE = 160;
async function heroFile(url: string | null, session: Session): Promise<string | null> {
  const ref = url ? session.refByUrl.get(url) : undefined;
  const file = ref ? session.files.find((f) => f.ref === ref) : undefined;
  if (!file || !SHRINKABLE.has(file.mime)) return null;
  if (file.blob.size <= HERO_COPY_BYTES) return `snaffle-asset:${file.ref}`;
  const small = await shrinkImage(file.blob, file.mime, HERO_SIZE);
  if (!small) return `snaffle-asset:${file.ref}`;
  const copy = String(session.nextRef++);
  session.bytes += small.size;
  // A distinct address: the server keeps one file per address in a clip.
  session.files.push({ ref: copy, url: `snaffle:main-picture-${copy}`, mime: small.type, blob: small });
  return `snaffle-asset:${copy}`;
}

/**
 * Keeps a stylesheet as a file of the clip. The server stores each distinct file once, so the
 * same stylesheet in many clips takes the space of one. Refused (the page keeps it in a <style>)
 * when it refers to the clip's other files and the server can't resolve those in a file.
 * Not counted against the clip's size budget: it was part of the page before, which isn't.
 */
function storeCss(css: string, session: Session, serverResolvesFiles: boolean): FetchResult {
  if (css.includes('snaffle-asset:') && !serverResolvesFiles) return { ok: false, error: 'server too old' };
  const blob = new Blob([css], { type: 'text/css' });
  const ref = String(session.nextRef++);
  // A distinct address for each: the server keeps one file per address in a clip.
  session.files.push({ ref, url: `snaffle:styles-${ref}.css`, mime: 'text/css', blob });
  return { ok: true, value: `snaffle-asset:${ref}` };
}

function guessType(url: string): string {
  const ext = new URL(url).pathname.split('.').pop()?.toLowerCase();
  const types: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
    ttf: 'font/ttf', otf: 'font/otf', css: 'text/css',
  };
  return types[ext ?? ''] ?? 'application/octet-stream';
}

// --- clipping ----------------------------------------------------------------------------------

async function badge(tabId: number, text: string, color: string) {
  await browser.action.setBadgeText({ tabId, text }).catch(() => {});
  await browser.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
}

async function failed(tabId: number, err: unknown): Promise<ClipResult> {
  await badge(tabId, '!', '#b3261e');
  console.error('[Snaffle] clip failed', err);
  const message = err instanceof ApiError || err instanceof Error ? err.message : String(err);
  return { ok: false, error: message };
}

/** Captures the page; uploads it, or first asks the popup about large files. */
async function clip(req: ClipRequest): Promise<ClipResult> {
  await badge(req.tabId, '…', '#6b6f76');
  pending.delete(req.tabId);
  const slot = await getActiveSlot();
  const stylesheetFiles = api<{ features?: string[] }>('/me', { slot })
    .then((me) => !!me.features?.includes('stylesheet-files'))
    .catch(() => false);
  const session: Session = { files: [], large: [], refByUrl: new Map(), missing: [], bytes: 0, nextRef: 1, asked: 0, done: 0, slot, stylesheetFiles };
  sessions.set(req.tabId, session);
  progress(req.tabId, 'reading', session, true);
  const tab = await browser.tabs.get(req.tabId).catch(() => null);
  if (req.bookmark) {
    sessions.delete(req.tabId);
    return clipBookmark(req, tab, slot);
  }
  // A tab showing a PDF is clipped as the PDF itself (the browser's viewer has no page to read).
  const tabUrl = tab?.url ?? '';
  const pdfType = await browser.scripting
    .executeScript({ target: { tabId: req.tabId }, func: () => document.contentType })
    .then((r) => r[0]?.result === 'application/pdf')
    .catch(() => null); // can't run there: Firefox's PDF viewer, or a page we may not read
  if (pdfType || (pdfType === null && /^https?:/i.test(tabUrl) && (await isPdfAt(tabUrl)))) {
    sessions.delete(req.tabId);
    return clipPdf(req, tabUrl, session);
  }
  let page: CapturedPage;
  try {
    page = await capture(req.tabId);
  } catch (err) {
    return failed(req.tabId, err);
  } finally {
    sessions.delete(req.tabId);
  }
  if (session.large.length && openPopups.has(req.tabId)) {
    // Hand the choice to the popup; it answers with a ClipDecision.
    await badge(req.tabId, '?', '#b45309');
    pending.set(req.tabId, { req, page, session });
    return { ok: 'choose', large: session.large.map(({ ref, url, mime, bytes }) => ({ ref, url, mime, bytes })) };
  }
  return finish(req, page, session, new Set());
}

/** Capture scripts still reading a page, by tab: called with the page when it arrives. */
const captureWaits = new Map<number, (reply: CaptureReply) => void>();
/** How long reading a page may take in all (downloads included). */
const CAPTURE_LIMIT_MS = 5 * 60 * 1000;

async function capture(tabId: number): Promise<CapturedPage> {
  try {
    await browser.scripting.executeScript({ target: { tabId }, files: ['/content-scripts/capture.js'] });
  } catch (err) {
    console.error('[Snaffle] could not inject capture script', err);
    throw new Error(`Snaffle isn't allowed to read this page (${errorText(err)}). Check the extension has access to this website.`);
  }
  // The page comes in a "capture-done" message (see CAPTURE_ACK_MS): wait for it.
  const result = new Promise<CaptureReply>((resolve, reject) => {
    const timer = setTimeout(() => {
      captureWaits.delete(tabId);
      reject(new Error("Couldn't read this page (it took over 5 minutes). Try reloading it, then clip again."));
    }, CAPTURE_LIMIT_MS);
    captureWaits.set(tabId, (reply) => (clearTimeout(timer), captureWaits.delete(tabId), resolve(reply)));
  });
  let started: CaptureStarted | undefined;
  try {
    started = (await browser.tabs.sendMessage(tabId, { type: 'capture' })) as CaptureStarted | undefined;
  } catch (err) {
    console.error('[Snaffle] no reply from capture script', err);
    captureWaits.get(tabId)?.({ ok: false, error: '' });
    throw new Error(`Couldn't read this page (${errorText(err)}). Try reloading the page, then clip again.`);
  }
  if (!started?.started) {
    captureWaits.get(tabId)?.({ ok: false, error: '' });
    throw new Error("Couldn't read this page (no reply from the page). Try reloading it, then clip again.");
  }
  const reply = await result;
  if (!reply.ok) throw new Error(`Couldn't read this page: ${reply.error}`);
  return reply.page;
}

/** Adds the chosen large files, records the rest as skipped, and uploads the clip. */
async function finish(req: ClipRequest, page: CapturedPage, session: Session, include: Set<string>): Promise<ClipResult> {
  await badge(req.tabId, '…', '#6b6f76');
  try {
    const skipped = new Map<string, string>(); // ref -> original URL
    for (const f of session.large) {
      const reason = await addLarge(f, include.has(f.ref), session);
      if (reason) {
        skipped.set(f.ref, f.url);
        session.missing.push({ url: f.url, reason });
      }
    }
    // Skipped files keep their original address in the snapshot (the viewer won't load it, but
    // it records what was there).
    const html = skipped.size
      ? page.html.replace(/snaffle-asset:([A-Za-z0-9_-]+)/g, (m, ref: string) => skipped.get(ref) ?? m)
      : page.html;

    const missing = [...page.missing, ...session.missing];
    const hero = await heroFile(page.hero, session);
    const meta = {
      url: page.url,
      title: req.title.trim() || page.title,
      note: req.note,
      // Servers from 0.3 take several; older ones read only folderId (the first).
      folderIds: req.folderIds.map(Number),
      folderId: req.folderIds[0] ? Number(req.folderIds[0]) : null,
      newFolder: req.newFolder ?? '',
      siteName: page.siteName,
      byline: page.byline,
      excerpt: page.excerpt,
      text: page.text,
      missing,
      // Servers before 0.2.5 ignore this. Left out if the icon was a large file that was skipped.
      icon: page.icon && !skipped.has(page.icon.slice('snaffle-asset:'.length)) ? page.icon : null,
      // Servers before 0.2.8 ignore this.
      hero,
      assets: session.files.map(({ ref, url, mime }) => ({ ref, url, mime })),
    };
    const form = new FormData();
    form.append('meta', JSON.stringify(meta));
    form.append('html', new Blob([html], { type: 'text/html' }), 'page.html');
    for (const f of session.files) form.append(`asset:${f.ref}`, f.blob, `asset-${f.ref}`);
    progress(req.tabId, 'uploading', session, true);
    const saved = await upload(form, session.slot);
    const lastFolderIds = [...req.folderIds];
    if (req.newFolder) lastFolderIds.push(await folderIdFor(req.newFolder, session.slot));
    const ids = lastFolderIds.filter(Boolean);
    await saveSettings({ lastFolderIds: ids.join(' '), lastFolderId: ids[0] ?? '' }, session.slot);
    await badge(req.tabId, '✓', '#2f6f5e');
    setTimeout(() => badge(req.tabId, '', '#2f6f5e'), 4000);
    return { ok: true, itemUrl: saved.url, archived: session.files.length, missing: missing.length };
  } catch (err) {
    return failed(req.tabId, err);
  }
}

/** Clip bookmark: the page's address, title, note, folders and site icon, without reading the
 * page. The server stores a clip with no saved page (every server version takes one). */
async function clipBookmark(req: ClipRequest, tab: { url?: string; title?: string; favIconUrl?: string } | null, slot: Slot): Promise<ClipResult> {
  try {
    const url = tab?.url ?? '';
    if (!/^https?:/i.test(url)) throw new Error('Only web pages (http or https) can be bookmarked.');
    const form = new FormData();
    const icon = await siteIcon(tab?.favIconUrl);
    const meta = {
      url,
      title: req.title.trim() || tab?.title || url,
      note: req.note,
      folderIds: req.folderIds.map(Number),
      folderId: req.folderIds[0] ? Number(req.folderIds[0]) : null,
      newFolder: req.newFolder ?? '',
      siteName: null,
      byline: null,
      excerpt: null,
      text: '',
      missing: [],
      icon: icon ? 'snaffle-asset:1' : null,
      hero: null,
      assets: icon ? [{ ref: '1', url: tab!.favIconUrl!, mime: icon.type }] : [],
    };
    form.append('meta', JSON.stringify(meta));
    if (icon) form.append('asset:1', icon, 'icon');
    const saved = await upload(form, slot);
    const lastFolderIds = [...req.folderIds];
    if (req.newFolder) lastFolderIds.push(await folderIdFor(req.newFolder, slot));
    const ids = lastFolderIds.filter(Boolean);
    await saveSettings({ lastFolderIds: ids.join(' '), lastFolderId: ids[0] ?? '' }, slot);
    await badge(req.tabId, '✓', '#2f6f5e');
    setTimeout(() => badge(req.tabId, '', '#2f6f5e'), 4000);
    return { ok: true, itemUrl: saved.url, archived: icon ? 1 : 0, missing: 0 };
  } catch (err) {
    return failed(req.tabId, err);
  }
}

/** The tab's own icon for a bookmark, if it's a small picture; null otherwise (it's optional). */
async function siteIcon(address: string | undefined): Promise<Blob | null> {
  if (!address || !/^(https?|data):/i.test(address)) return null;
  try {
    const res = await fetch(address, { credentials: 'omit', cache: 'force-cache' });
    const blob = res.ok ? await res.blob() : null;
    return blob && /^image\//.test(blob.type) && blob.size <= 512 * 1024 ? blob : null;
  } catch {
    return null;
  }
}

/** Whether the address serves a PDF (its first bytes; the download stops there). */
async function isPdfAt(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
    if (!res.ok || !res.body) return false;
    const reader = res.body.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    return !!value && new TextDecoder('latin1').decode(value.subarray(0, 1024)).includes('%PDF-');
  } catch {
    return false;
  }
}

/** Clips a tab showing a PDF: the PDF goes to the server as the clip's one file (meta.pdf), which
 * shows it in place of a saved page and reads its words for search. */
async function clipPdf(req: ClipRequest, url: string, session: Session): Promise<ClipResult> {
  try {
    if (!/^https?:/i.test(url)) {
      throw new Error("Only PDFs on the web can be clipped. To keep a PDF from your computer, drag it into a note on the website.");
    }
    const me = await api<{ features?: string[] }>('/me', { slot: session.slot }).catch(() => null);
    if (!me?.features?.includes('pdf-clips')) throw new Error('Your Snaffle server is too old to clip PDFs. Update it, then try again.');
    progress(req.tabId, 'reading', session, true);
    let blob: Blob;
    try {
      const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
      if (!res.ok) throw new Error(`the site returned HTTP ${res.status}`);
      blob = await res.blob();
    } catch (err) {
      throw new Error(`Couldn't download the PDF (${errorText(err)}).`);
    }
    if (blob.size > MAX_ASSET_BYTES) throw new Error(`This PDF is ${(blob.size / MB).toFixed(1)} MB, over the ${MAX_ASSET_BYTES / MB} MB limit.`);
    let name = '';
    try {
      name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    } catch {
      /* keep '' */
    }
    const meta = {
      url,
      title: req.title.trim() || name.replace(/\.pdf$/i, '') || url,
      note: req.note,
      folderIds: req.folderIds.map(Number),
      folderId: req.folderIds[0] ? Number(req.folderIds[0]) : null,
      newFolder: req.newFolder ?? '',
      siteName: null,
      byline: null,
      excerpt: null,
      text: '',
      missing: [],
      icon: null,
      hero: null,
      pdf: '1',
      assets: [{ ref: '1', url, mime: 'application/pdf' }],
    };
    const form = new FormData();
    form.append('meta', JSON.stringify(meta));
    form.append('asset:1', blob, name || 'document.pdf');
    progress(req.tabId, 'uploading', session, true);
    const saved = await upload(form, session.slot);
    const lastFolderIds = [...req.folderIds];
    if (req.newFolder) lastFolderIds.push(await folderIdFor(req.newFolder, session.slot));
    const ids = lastFolderIds.filter(Boolean);
    await saveSettings({ lastFolderIds: ids.join(' '), lastFolderId: ids[0] ?? '' }, session.slot);
    await badge(req.tabId, '✓', '#2f6f5e');
    setTimeout(() => badge(req.tabId, '', '#2f6f5e'), 4000);
    return { ok: true, itemUrl: saved.url, archived: 1, missing: 0 };
  } catch (err) {
    return failed(req.tabId, err);
  }
}

/** Includes a large file if chosen and possible. Returns why it was left out, or null. */
async function addLarge(f: Large, chosen: boolean, session: Session): Promise<string | null> {
  const size = `${(f.bytes / MB).toFixed(1)} MB`;
  if (!chosen) return `${size}, over ${LARGE_BYTES / MB} MB: skipped`;
  if (f.bytes > MAX_ASSET_BYTES) return `${size}, over the ${MAX_ASSET_BYTES / MB} MB limit`;
  let blob = f.blob;
  if (!blob) {
    try {
      const res = await fetch(f.url, { credentials: 'include', cache: 'force-cache' });
      if (!res.ok) return `the site returned HTTP ${res.status}`;
      blob = await res.blob();
    } catch (err) {
      return `couldn't download (${errorText(err)})`;
    }
    if (blob.size > MAX_ASSET_BYTES) return `${(blob.size / MB).toFixed(1)} MB, over the ${MAX_ASSET_BYTES / MB} MB limit`;
  }
  if (session.bytes + blob.size > MAX_CLIP_BYTES) return `clip over ${MAX_CLIP_BYTES / MB} MB in total`;
  session.bytes += blob.size;
  session.files.push({ ref: f.ref, url: f.url, mime: f.mime, blob });
  return null;
}

/** Uploads a clip as multipart form data (pages with many images are too big for JSON). */
async function upload(form: FormData, slot: Slot): Promise<{ id: number; url: string }> {
  const { serverUrl, token } = await getSettings(slot);
  if (!serverUrl || !token) throw new ApiError('Not set up. Open the extension options to sign in.', 401);
  let res: Response;
  try {
    res = await fetch(`${serverUrl}/api/clips`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  } catch {
    throw new ApiError(`Can't reach ${serverUrl}. Is the server running?`, 0);
  }
  const data = (await res.json().catch(() => ({}))) as { id?: number; url?: string; error?: string };
  if (res.status === 401) await forgetSignIn(slot);
  if (!res.ok || !data.url) throw new ApiError(serverError(serverUrl, res.status, data.error), res.status);
  return { id: data.id!, url: data.url };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** After creating a folder from the popup, remember its id so it's preselected next time. */
async function folderIdFor(name: string, slot: Slot): Promise<string> {
  const folders = await api<{ id: number; name: string }[]>('/folders', { slot }).catch(() => []);
  return String(folders.find((t) => t.name.toLowerCase() === name.trim().toLowerCase())?.id ?? '');
}
