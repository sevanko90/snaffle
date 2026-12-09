// No imports: the note editor's bundle (server/web/) uses this too, so typed addresses link as
// they will when the note is read.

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
 * The note editor once saved a typed address as "https\://…" (markdown's way of keeping it
 * from becoming a link). Undo that, so the address links when read and in the editor.
 */
export function unescapeAddresses(markdown: string): string {
  return markdown.replace(/\b(https?)\\:(?=\/\/)/gi, '$1:');
}
