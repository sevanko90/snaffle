import { raw } from 'hono/html';
import { HIGHLIGHT_END, HIGHLIGHT_START } from '../store/items.ts';

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

// Web addresses in plain text: http(s):// or a bare www. (not after a letter, dot, slash or @).
// Stops at whitespace, quotes, angle brackets, the search markers and the snippet ellipsis.
const URL_RE = /(?<![\w.\/@-])(?:https?:\/\/|www\.)[^\s<>"'\u0001\u0002\u2026]+/gi;
const TRAILING = /[.,;:!?'"*_]+$/;

/** Web addresses in `text` as [start, end, href]. Trailing punctuation stays out of the link. */
export function findLinks(text: string, truncated = false): [number, number, string][] {
  const links: [number, number, string][] = [];
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0];
    // Drop trailing punctuation, and closing brackets that have no opening one in the address.
    for (;;) {
      const before = url;
      url = url.replace(TRAILING, '');
      for (const [open, close] of ['()', '[]', '{}']) {
        if (url.endsWith(close) && url.split(open).length < url.split(close).length) url = url.slice(0, -1);
      }
      if (url === before) break;
    }
    const start = m.index!;
    const end = start + url.length;
    // A cut-off address (the text was shortened, or a search snippet ends in "…") would link to
    // the wrong place.
    if (truncated && end === text.length) continue;
    if (text[end] === '\u2026') continue;
    if (/^(https?:\/\/|www\.)$/i.test(url)) continue;
    const href = /^www\./i.test(url) ? `https://${url}` : url;
    links.push([start, end, href]);
  }
  return links;
}

/**
 * Plain text as HTML: escapes everything, turns web addresses into links (new tab) and, in a
 * search snippet, the FTS match markers into <mark>. `truncated` means the text was cut short, so
 * an address at the very end is left as text.
 */
export function richText(input: string, { truncated = false } = {}) {
  // Note where the markers sit, then work on the text without them so addresses are whole.
  const marks: number[] = [];
  let text = '';
  for (const ch of input) {
    if (ch === HIGHLIGHT_START || ch === HIGHLIGHT_END) marks.push(text.length);
    else text += ch;
  }
  const links = findLinks(text, truncated);
  // Every place something opens or closes; the text between two of them is one run.
  const cuts = [...new Set([0, text.length, ...marks, ...links.flatMap(([s, e]) => [s, e])])].sort((a, b) => a - b);
  let html = '';
  let link = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i], cuts[i + 1]];
    const current = links[link];
    if (current && from === current[0]) {
      html += `<a href="${escapeHtml(current[2])}" target="_blank" rel="noopener noreferrer">`;
    }
    // Inside a match when an odd number of markers come at or before this run.
    const marked = marks.filter((m) => m <= from).length % 2 === 1;
    const run = escapeHtml(text.slice(from, to));
    html += marked ? `<mark>${run}</mark>` : run;
    if (current && to === current[1]) {
      html += '</a>';
      link++;
    }
  }
  return raw(html);
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export const formatDate = (unix: number) => dateFmt.format(new Date(unix * 1000));
export const formatDateTime = (unix: number) => timeFmt.format(new Date(unix * 1000));

/** "just now", "40 minutes ago", "3 days ago"; older than a month gives the date. */
export function timeAgo(unix: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - unix));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return unit(Math.floor(s / 60), 'minute');
  if (s < 86400) return unit(Math.floor(s / 3600), 'hour');
  if (s < 30 * 86400) return unit(Math.floor(s / 86400), 'day');
  return `on ${formatDate(unix)}`;
}

export function hostname(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function formatBytes(n: number | null): string {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
