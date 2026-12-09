import MarkdownIt from 'markdown-it';
import { raw } from 'hono/html';
import { findLinks, unescapeAddresses } from './links.ts';

// Notes are markdown. Raw HTML in a note is shown as text, links go only to web and mail
// addresses, and pictures come only from the note's own files ("asset/<id>", the same relative
// path saved pages use), so a note never loads anything from elsewhere.

/** A note's own picture: "asset/" and the file's 64-character fingerprint. */
export const NOTE_ASSET = /^asset\/([0-9a-f]{64})$/;

const md = new MarkdownIt('default', { html: false, linkify: true, breaks: true, typographer: false });

// As before markdown: "www." addresses become links too (but not bare names like "notes.md").
md.linkify.add('www.', {
  // The address's length after "www.", using the same rules as plain-text links.
  validate(text, pos) {
    const [first] = findLinks('www.' + text.slice(pos));
    return first && first[0] === 0 ? first[1] - 4 : 0;
  },
  normalize(match) {
    match.url = 'https://' + match.url;
  },
});

md.validateLink = (url: string) => /^(https?:|mailto:)/i.test(url.trim()) || NOTE_ASSET.test(url.trim());

type Env = { assetBase?: string; widths?: Map<string, number> };

/**
 * A picture's brackets as the formatted editor (Milkdown) writes them: description, then its size
 * as a share of the fitted size after a "|" ("Tap|0.78"); a bracket that is only a number is a
 * size. Same rules as Milkdown's parseImageBlockAlt.
 */
export function pictureAlt(value: string): { alt: string; ratio: number } {
  const written = (n: number) => (n > 0 && /^\d+\.\d{2}$/.test(n.toFixed(2)) ? Number(n.toFixed(2)) : null);
  if (/^\d+\.\d+$/.test(value)) return { alt: '', ratio: written(Number(value)) ?? 1 };
  const bar = value.lastIndexOf('|');
  if (bar !== -1) {
    const suffix = value.slice(bar + 1);
    const ratio = /^\d+\.\d{2}$/.test(suffix) ? written(Number(suffix)) : null;
    if (ratio !== null) return { alt: value.slice(0, bar), ratio };
  }
  return { alt: value, ratio: 1 };
}

// Pictures: the note's own files only, through the item's file route. Anything else is shown as
// its description, so nothing outside loads.
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const { assetBase, widths } = (env ?? {}) as Env;
  const token = tokens[idx];
  const { alt, ratio } = pictureAlt(self.renderInlineAsText(token.children ?? [], options, env));
  const id = NOTE_ASSET.exec(String(token.attrGet('src') ?? ''))?.[1];
  if (!id || !assetBase) return md.utils.escapeHtml(alt);
  // On its own line, with a caption under it: the title the formatted editor writes, else the
  // description in the brackets. Spans, as the picture sits inside a paragraph.
  const esc = md.utils.escapeHtml;
  const text = alt.trim();
  const caption = String(token.attrGet('title') ?? '').trim() || text;
  // Sized as the editor shows it: a share of the picture fitted to the note (its own width, or
  // the note's if narrower), so it scales with the pane.
  const width = widths?.get(id);
  const size =
    ratio === 1 ? '' : width ? `min(${+(ratio * 100).toFixed(2)}%, ${Math.round(width * ratio)}px)` : `${+(ratio * 100).toFixed(2)}%`;
  const img =
    `<img src="${esc(assetBase + 'asset/' + id)}" alt="${esc(text)}" loading="lazy"` +
    `${size ? ` style="width: ${size}"` : ''}>`;
  const cap = caption ? `<span class="md-caption"${text === caption ? ' aria-hidden="true"' : ''}>${esc(caption)}</span>` : '';
  return `<span class="md-picture">${img}${cap}</span>`;
};

// Links open in a new tab, as everywhere else on the site. A link to one of the note's own files
// goes through the item's file route.
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const { assetBase } = (env ?? {}) as Env;
  const token = tokens[idx];
  const href = String(token.attrGet('href') ?? '');
  if (NOTE_ASSET.test(href)) token.attrSet('href', assetBase ? assetBase + href : '#');
  token.attrSet('target', '_blank');
  token.attrSet('rel', 'noopener noreferrer');
  return self.renderToken(tokens, idx, options);
};

/**
 * A note as HTML. `assetBase` is where the item's files are served from (ending in "/"), for
 * example "/u/1/items/7/"; without it, pictures show as their description.
 */
export function renderNote(note: string, { assetBase, widths }: Env = {}) {
  return raw(md.render(unescapeAddresses(note), { assetBase, widths } satisfies Env));
}

/**
 * A note as plain text, for the library's two-line preview: the words without the markdown,
 * one line per paragraph, list item or table row. Pictures are left out.
 */
export function noteText(note: string): string {
  const lines: string[] = [];
  let line = '';
  const flush = () => {
    if (line.trim()) lines.push(line.trim());
    line = '';
  };
  for (const token of md.parse(note, {})) {
    if (token.type === 'inline') {
      for (const child of token.children ?? []) {
        if (child.type === 'text' || child.type === 'code_inline') line += child.content;
        else if (child.type === 'softbreak' || child.type === 'hardbreak') line += ' ';
      }
      line += ' ';
    } else if (token.type === 'code_block' || token.type === 'fence') {
      flush();
      line = token.content;
      flush();
    } else if (token.nesting === -1 && /^(paragraph|heading|tr|blockquote)_close$/.test(token.type)) {
      flush();
    }
  }
  flush();
  return lines.join('\n');
}
