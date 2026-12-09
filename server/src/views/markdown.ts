import MarkdownIt from 'markdown-it';
import { raw } from 'hono/html';
import { findLinks, unescapeAddresses } from './links.ts';
import { svg } from '../shared/icons.ts';
import type { NoteFile } from '../store/assets.ts';
import { formatBytes } from './util.ts';

// Notes are markdown. Raw HTML in a note is shown as text, links go only to web and mail
// addresses, and pictures come only from the note's own files ("asset/<id>", the same relative
// path saved pages use), so a note never loads anything from elsewhere. A link to one of the
// note's PDFs ("[Manual.pdf](asset/<id>)") shows as a chip: name and size.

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

/** `files`: the note's own files (type, size, picture width), from the store. */
type Env = { assetBase?: string; files?: Map<string, NoteFile>; inPdf?: boolean };

export const PDF = 'application/pdf';

/**
 * A picture's brackets as the formatted editor (Milkdown) writes them: description, then its size
 * as a share of the fitted size after a "|" ("Tap|0.78"); a bracket that is only a number is a
 * size. Same rules as Milkdown's parseImageBlockAlt.
 */
// Task lists ("- [ ] to do", "- [x] done"), as GFM and the editor write them: the item gets a
// tick box (not one you can tick here: Edit changes it).
md.core.ruler.after('inline', 'task-lists', (state) => {
  const tokens = state.tokens;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]!;
    if (inline.type !== 'inline' || tokens[i - 1]!.type !== 'paragraph_open' || tokens[i - 2]!.type !== 'list_item_open') continue;
    const m = inline.content.match(/^\[([ xX])\] /);
    const first = inline.children?.[0];
    if (!m || !first || first.type !== 'text' || !first.content.startsWith(m[0])) continue;
    first.content = first.content.slice(m[0].length);
    inline.content = inline.content.slice(m[0].length);
    const box = new state.Token('html_inline', '', 0);
    box.content = `<input type="checkbox" class="task" disabled${m[1] === ' ' ? '' : ' checked'} aria-label="${m[1] === ' ' ? 'To do' : 'Done'}"> `;
    inline.children!.unshift(box);
    tokens[i - 2]!.attrJoin('class', 'task');
    // The list itself, for its style: the nearest list opening before this item.
    for (let j = i - 3; j >= 0; j--) {
      const t = tokens[j]!;
      if ((t.type === 'bullet_list_open' || t.type === 'ordered_list_open') && t.level === tokens[i - 2]!.level - 1) {
        t.attrJoin('class', 'tasks');
        break;
      }
    }
  }
});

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
  const { assetBase, files } = (env ?? {}) as Env;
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
  const width = files?.get(id)?.width;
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
  const e = (env ?? {}) as Env;
  const token = tokens[idx];
  const href = String(token.attrGet('href') ?? '');
  const id = NOTE_ASSET.exec(href)?.[1];
  if (id) token.attrSet('href', e.assetBase ? e.assetBase + href : '#');
  token.attrSet('target', '_blank');
  token.attrSet('rel', 'noopener noreferrer');
  const file = id ? e.files?.get(id) : undefined;
  e.inPdf = file?.mime === PDF;
  if (!e.inPdf) return self.renderToken(tokens, idx, options);
  // A PDF: a chip, which opens it (app.js shows it in the note's PDF panel instead, if there).
  token.attrJoin('class', 'pdf-chip');
  token.attrSet('data-pdf', id!);
  token.attrSet('data-size', formatBytes(file!.bytes));
  return self.renderToken(tokens, idx, options) + svg('note', 15) + '<b>';
};
md.renderer.rules.link_close = (tokens, idx, options, env, self) => {
  const e = (env ?? {}) as Env;
  if (!e.inPdf) return self.renderToken(tokens, idx, options);
  e.inPdf = false;
  const open = tokens.slice(0, idx).findLast((t) => t.type === 'link_open');
  const size = String(open?.attrGet('data-size') ?? '');
  return `</b>${size ? `<small>${md.utils.escapeHtml(size)}</small>` : ''}` + self.renderToken(tokens, idx, options);
};

/**
 * A note as HTML. `assetBase` is where the item's files are served from (ending in "/"), for
 * example "/u/1/items/7/"; without it, pictures show as their description.
 */
export function renderNote(note: string, { assetBase, files }: Env = {}) {
  return raw(md.render(unescapeAddresses(note), { assetBase, files } satisfies Env));
}

/** The note's PDFs in the order it names them, each with the name its link shows. */
export function notePdfs(note: string, files: Map<string, NoteFile>): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  const seen = new Set<string>();
  const walk = (tokens: ReturnType<typeof md.parse>) => {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t.children) walk(t.children);
      if (t.type !== 'link_open') continue;
      const id = NOTE_ASSET.exec(String(t.attrGet('href') ?? ''))?.[1];
      if (!id || seen.has(id) || files.get(id)?.mime !== PDF) continue;
      let name = '';
      for (let j = i + 1; j < tokens.length && tokens[j]!.type !== 'link_close'; j++) name += tokens[j]!.content;
      seen.add(id);
      out.push({ id, name: name.trim() || 'PDF' });
    }
  };
  walk(md.parse(note, {}));
  return out;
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
