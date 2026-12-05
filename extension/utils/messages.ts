/** A captured page, as sent to the server. */
export type CapturedPage = {
  url: string;
  title: string;
  siteName: string | null;
  byline: string | null;
  excerpt: string | null;
  text: string;
  html: string;
  /** Assets that could not be inlined (too big, failed to load). */
  skipped: number;
};

export type ClipRequest = {
  type: 'clip';
  tabId: number;
  title: string;
  note: string;
  themeId: string; // '' = no theme
  newTheme: string;
};

export type ClipResult = { ok: true; itemUrl: string; skipped: number } | { ok: false; error: string };

/** Content script -> background: fetch an asset the page itself may not be allowed to. */
export type FetchRequest = { type: 'fetch-asset'; url: string; as: 'text' | 'dataUrl' };
export type FetchResult = { ok: true; value: string; bytes: number } | { ok: false; error: string };
