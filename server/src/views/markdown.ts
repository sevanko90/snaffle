import MarkdownIt from 'markdown-it';
import { raw } from 'hono/html';
import { findLinks } from './util.ts';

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

type Env = { assetBase?: string };

// Pictures: the note's own files only, through the item's file route. Anything else is shown as
// its description, so nothing outside loads.
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const { assetBase } = (env ?? {}) as Env;
  const token = tokens[idx];
  const alt = self.renderInlineAsText(token.children ?? [], options, env);
  const id = NOTE_ASSET.exec(String(token.attrGet('src') ?? ''))?.[1];
  if (!id || !assetBase) return md.utils.escapeHtml(alt);
  // On its own line, with the description (if any) as a caption under it. Spans, as the picture
  // sits inside a paragraph.
  const text = alt.trim();
  const img = `<img src="${md.utils.escapeHtml(assetBase + 'asset/' + id)}" alt="${md.utils.escapeHtml(text)}" loading="lazy">`;
  const caption = text ? `<span class="md-caption" aria-hidden="true">${md.utils.escapeHtml(text)}</span>` : '';
  return `<span class="md-picture">${img}${caption}</span>`;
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
export function renderNote(note: string, { assetBase }: { assetBase?: string } = {}) {
  return raw(md.render(note, { assetBase } satisfies Env));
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
