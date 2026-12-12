/** A captured page, as sent to the server. */
export type CapturedPage = {
  url: string;
  title: string;
  siteName: string | null;
  byline: string | null;
  excerpt: string | null;
  text: string;
  /** Snapshot. Archived files appear as "snaffle-asset:<ref>" placeholders. */
  html: string;
  /** Parts the page itself couldn't archive (e.g. video), reported by the capture script. */
  missing: MissingAsset[];
  /** The site's icon, archived: a "snaffle-asset:<ref>" placeholder, or null if there's none. */
  icon: string | null;
  /** The page's main picture (product photo, lead image): its address as archived, or null. */
  hero: string | null;
};

export type MissingAsset = { url: string; reason: string };

export type ClipRequest = {
  type: 'clip';
  tabId: number;
  title: string;
  note: string;
  /** Folders to clip into (ids); none: "No folder". */
  folderIds: string[];
  /** A folder to create and clip into as well (by name); ''. */
  newFolder?: string;
  /** Clip bookmark: save only the address, title, note, folders and site icon, not the page. */
  bookmark?: boolean;
};

/** A file over the size threshold, set aside so the user can choose to include it. */
export type LargeFile = { ref: string; url: string; mime: string; bytes: number };

export type ClipResult =
  | { ok: true; itemUrl: string; archived: number; missing: number }
  /** Capture done, but some files are large: the popup asks which to include, then sends ClipDecision. */
  | { ok: 'choose'; large: LargeFile[] }
  | { ok: false; error: string };

/** Popup -> background: which large files (by ref) to include. The rest are skipped. */
export type ClipDecision = { type: 'clip-decide'; tabId: number; include: string[] };

/** Name prefix of the port the popup holds open; if it closes mid-choice, large files are skipped. */
export const POPUP_PORT = 'snaffle-popup:';
/** Background -> popup (over its port): how the clip is getting on. */
export type ClipProgress = { type: 'progress'; phase: 'reading' | 'files' | 'uploading'; done: number; total: number; bytes: number };

/**
 * Content script -> background: fetch a file the page itself may not be allowed to (CORS).
 * "text" returns the text (stylesheets). "asset" keeps the bytes in the background for upload
 * and returns a "snaffle-asset:<ref>" placeholder to put in the snapshot.
 */
export type FetchRequest = {
  type: 'fetch-asset';
  /** The file's address; for a canvas, a label ("snaffle:canvas-1.png") and its pixels in data. */
  url: string;
  /** A canvas's picture as a data: URL (PNG), kept like any image (shrunk, JPEG or WebP). */
  data?: string;
  as: 'text' | 'asset';
  /** Don't list a failure as a missing part (the site icon: the page itself doesn't show it). */
  quiet?: boolean;
  /** An image larger than the page needs: shrink it so its longest side is this many pixels
   * (if that makes the file smaller). */
  fit?: number;
  /** The plain colour the image always sits on in the page ("rgb(r, g, b)"). Where the browser
   * can't write WebP (Safari), a transparent image is flattened onto it and kept as JPEG. */
  matte?: string;
};
export type FetchResult = { ok: true; value: string } | { ok: false; error: string };
/** Content script -> background: keep a stylesheet the capture made (styles web components set
 * from script) as an archived file. Replies like FetchRequest with a placeholder. */
export type StoreCssRequest = { type: 'store-css'; css: string };

/** Background -> content script: capture the page. Reply from the content script. */
export type CaptureReply = { ok: true; page: CapturedPage } | { ok: false; error: string };

/**
 * Reading a page takes as long as its files take to download (a minute on a big shop page), so
 * the capture script doesn't answer "capture" with the page: it answers at once that it has
 * started, then sends the page in a CaptureDone message. Browsers give up on an answer held open
 * too long (Safari reports "no reply"), so the answer must come within CAPTURE_ACK_MS; the e2e
 * suite checks it.
 */
export const CAPTURE_ACK_MS = 2000;
export type CaptureStarted = { started: true };
/** Capture script -> background: the page, once read. */
export type CaptureDone = { type: 'capture-done'; reply: CaptureReply };
