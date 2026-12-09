// Evernote export (.enex) import. The file is read as it arrives, one note at a time, so a large
// notebook never sits in memory and no unencrypted copy is written to disk.
//
// An .enex file is XML: <en-export> holds <note>s, each with a <title>, dates, <tag>s,
// <note-attributes> (source, source-url), its <content> (ENML, an XHTML dialect, as CDATA) and
// its <resource>s (files, base64, after the content). The content places a file with
// <en-media hash="<md5 of the file>">.
//
// Written notes become notes (markdown, with their pictures and PDFs). Web clips (source
// "web.clip…") become clips whose saved page is their HTML. Tags become a last line of the text.

import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import TurndownService from 'turndown';
// @ts-expect-error: no types published
import { gfm } from 'turndown-plugin-gfm';
import { createClip, createNote, setItemDates, type UploadedAsset } from '../store/items.ts';
import { deleteUnusedAssets, pictureSize, saveAsset, setPdfText, setPictureSize } from '../store/assets.ts';
import { isPdf, pdfText } from '../pdftext.ts';
import { NOTE_PDF_MB, NOTE_PICTURE_MB, pdfName, pictureType } from '../notefiles.ts';

export const ENEX_MAX_MB = 500;
const MB = 1024 * 1024;
// A file's base64 is 4/3 of its size (plus line breaks); past this it can't be kept anyway.
const MAX_BASE64 = Math.ceil((NOTE_PDF_MB * MB * 4) / 3) + 2 * MB;

export const ENCRYPTED = 'Encrypted text (not imported)';

export type Problem = { title: string; reasons: string[] };
export type Progress = { notes: number; clips: number };
export type Result = Progress & { problems: Problem[] };

type Resource = { hash: string; content: Buffer | null; bytes: number; name: string; mime: string };
type EnexNote = {
  title: string;
  content: string;
  created: string;
  updated: string;
  tags: string[];
  source: string;
  sourceUrl: string;
  resources: Resource[];
};

/** "20230622T103810Z" as unix seconds. */
export function enexDate(s: string): number | null {
  const m = s.trim().match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) return null;
  const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

const sizeText = (bytes: number) => (bytes >= MB ? `${Math.round(bytes / MB)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Reads an .enex stream and saves its notes into the given folders (as the current user).
 * Calls onProgress after each note. Throws if the file isn't an Evernote export or its XML
 * breaks; the notes before that point are kept.
 */
export async function importEnex(
  input: AsyncIterable<Uint8Array>,
  folderIds: number[],
  onProgress: (p: Progress) => void = () => {},
): Promise<Result> {
  const result: Result = { notes: 0, clips: 0, problems: [] };
  const parser = new SaxesParser();
  const stack: string[] = [];
  const done: EnexNote[] = [];
  let note: EnexNote | null = null;
  let res: { data: string[]; length: number; mime: string; name: string } | null = null;
  let sawExport = false;
  let error = null as Error | null;

  parser.on('error', (e) => {
    error ??= e;
  });
  parser.on('opentag', (tag) => {
    stack.push(tag.name);
    if (tag.name === 'en-export') sawExport = true;
    else if (tag.name === 'note' && stack.length === 2) {
      note = { title: '', content: '', created: '', updated: '', tags: [], source: '', sourceUrl: '', resources: [] };
    } else if (tag.name === 'resource' && note) res = { data: [], length: 0, mime: '', name: '' };
  });
  const onText = (t: string) => {
    if (!note) return;
    const name = stack[stack.length - 1];
    const parent = stack[stack.length - 2];
    if (res) {
      if (name === 'data' && parent === 'resource') {
        // Past the largest file a note can hold, keep counting but drop the data.
        res.length += t.length;
        if (res.length <= MAX_BASE64) res.data.push(t);
      } else if (name === 'mime' && parent === 'resource') res.mime += t;
      else if (name === 'file-name' && parent === 'resource-attributes') res.name += t;
      return;
    }
    if (parent === 'note') {
      if (name === 'title') note.title += t;
      else if (name === 'content') note.content += t;
      else if (name === 'created') note.created += t;
      else if (name === 'updated') note.updated += t;
    } else if (parent === 'note-attributes') {
      if (name === 'source') note.source += t;
      else if (name === 'source-url') note.sourceUrl += t;
    }
  };
  // Tags: join runs of the same <tag> (an entity splits the text).
  let tagOpen = false;
  parser.on('text', (t) => {
    if (note && stack[stack.length - 1] === 'tag' && stack[stack.length - 2] === 'note') {
      if (tagOpen) note.tags[note.tags.length - 1] += t;
      else note.tags.push(t), (tagOpen = true);
      return;
    }
    onText(t);
  });
  parser.on('cdata', onText);
  parser.on('closetag', (tag) => {
    stack.pop();
    if (tag.name === 'tag') tagOpen = false;
    if (tag.name === 'resource' && note && res) {
      const r = res;
      res = null;
      if (r.length > MAX_BASE64) {
        note.resources.push({ hash: '', content: null, bytes: Math.floor((r.length * 3) / 4), name: r.name.trim(), mime: r.mime.trim() });
      } else {
        const content = Buffer.from(r.data.join(''), 'base64');
        const hash = createHash('md5').update(content).digest('hex');
        note.resources.push({ hash, content, bytes: content.length, name: r.name.trim(), mime: r.mime.trim() });
      }
    } else if (tag.name === 'note' && note && stack.length === 1) {
      done.push(note);
      note = null;
    }
  });

  const decoder = new TextDecoder('utf-8');
  let checked = false;
  for await (const chunk of input) {
    parser.write(decoder.decode(chunk, { stream: true }));
    if (error) break;
    if (!checked && stack.length) {
      if (!sawExport) throw new Error("This isn't an Evernote export (.enex) file.");
      checked = true;
    }
    while (done.length) {
      await saveNote(done.shift()!, folderIds, result);
      onProgress({ notes: result.notes, clips: result.clips });
    }
  }
  if (!error) {
    parser.write(decoder.decode());
    parser.close();
  }
  while (done.length && !error) {
    await saveNote(done.shift()!, folderIds, result);
    onProgress({ notes: result.notes, clips: result.clips });
  }
  if (!sawExport) throw new Error("This isn't an Evernote export (.enex) file.");
  if (error) throw new Error(`The file is damaged after ${result.notes + result.clips} notes; those were imported.`);
  return result;
}

// --- one note ----------------------------------------------------------------------------------

type Kept = { kind: 'picture' | 'pdf'; id?: string; ref: string; name: string; mime: string; content: Buffer };

/** Each file the note names, as a picture or a PDF; the others are reported. */
function sortFiles(n: EnexNote, reasons: string[]): Map<string, Kept> {
  const kept = new Map<string, Kept>();
  for (const r of n.resources) {
    const label = r.name ? `"${r.name}"` : 'a file';
    if (!r.content) {
      reasons.push(`${label} (${sizeText(r.bytes)}) is over the ${NOTE_PDF_MB} MB limit and was left out.`);
      continue;
    }
    const picture = pictureType(r.content);
    if (picture) {
      if (r.bytes > NOTE_PICTURE_MB * MB) reasons.push(`${label} (${sizeText(r.bytes)}) is over the ${NOTE_PICTURE_MB} MB limit for pictures and was left out.`);
      else kept.set(r.hash, { kind: 'picture', ref: r.hash, name: r.name, mime: picture, content: r.content });
    } else if (isPdf(r.content)) {
      kept.set(r.hash, { kind: 'pdf', ref: r.hash, name: pdfName(r.name || 'Document.pdf'), mime: 'application/pdf', content: r.content });
    } else {
      reasons.push(`${label} (${r.mime || 'unknown type'}) was left out: notes hold pictures and PDFs.`);
    }
  }
  return kept;
}

/** The ENML document without its XML declaration and doctype, with self-closing Evernote
 * elements opened and closed (an HTML parser would otherwise wrap what follows them). */
function enmlBody(content: string): string {
  return content
    .replace(/<\?xml[^>]*\?>/gi, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<(en-media|en-todo|en-crypt)\b([^>]*?)\/>/gi, '<$1$2></$1>')
    .replace(/<en-crypt\b[^>]*>[\s\S]*?<\/en-crypt>/gi, '<en-crypt></en-crypt>');
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1] ?? tag.match(new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i'))?.[1];

async function saveNote(n: EnexNote, folderIds: number[], result: Result) {
  const title = n.title.trim().replace(/\s+/g, ' ').slice(0, 500) || 'Untitled note';
  const reasons: string[] = [];
  const tags = n.tags.map((t) => t.trim()).filter(Boolean);
  const tagLine = tags.length ? `Imported tags from Evernote: ${tags.join(', ')}` : '';
  const files = sortFiles(n, reasons);
  const body = enmlBody(n.content);
  if (/<en-crypt/i.test(body)) reasons.push(`Has encrypted text, kept as "${ENCRYPTED}".`);
  const created = enexDate(n.created);
  const updated = enexDate(n.updated);
  const sourceUrl = /^https?:\/\//i.test(n.sourceUrl.trim()) ? n.sourceUrl.trim() : '';

  try {
    let id: number;
    if (/^web\.clip/i.test(n.source.trim())) {
      id = saveClip(title, body, files, sourceUrl, tagLine, folderIds);
      result.clips++;
    } else {
      id = await saveWrittenNote(title, body, files, sourceUrl, tagLine, folderIds);
      result.notes++;
    }
    setItemDates(id, created, updated);
  } catch (err) {
    reasons.unshift(`Couldn't be imported (${err instanceof Error ? err.message : 'error'}).`);
  }
  if (reasons.length) result.problems.push({ title, reasons });
}

// --- written notes: ENML to markdown -----------------------------------------------------------

function turndown(files: Map<string, Kept>, used: Set<string>): TurndownService {
  const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', hr: '---' });
  td.use(gfm);
  td.addRule('enMedia', {
    filter: (node) => node.nodeName === 'EN-MEDIA',
    replacement: (_content, node) => {
      const file = files.get(((node as Element).getAttribute('hash') ?? '').toLowerCase());
      if (!file?.id) return '';
      used.add(file.ref);
      return file.kind === 'picture' ? `![](asset/${file.id})` : `[${file.name}](asset/${file.id})`;
    },
  });
  td.addRule('enTodo', {
    filter: (node) => node.nodeName === 'EN-TODO',
    replacement: (_content, node) => {
      const checked = /^true$/i.test((node as Element).getAttribute('checked') ?? '');
      const first = !node.previousSibling || /^\s*$/.test(node.previousSibling.textContent ?? '') && !node.previousSibling.previousSibling;
      return `${first ? '- ' : ''}[${checked ? 'x' : ' '}] `;
    },
  });
  // Tables as markdown tables: Evernote's have no heading row (the plugin's need one), so the
  // first row is the heading. A cell is one line.
  td.addRule('table', {
    filter: 'table',
    replacement: (_content, node) => {
      const rows: Element[] = [];
      for (const child of [...node.childNodes] as Element[]) {
        if (child.nodeName === 'TR') rows.push(child);
        else if (/^(THEAD|TBODY|TFOOT)$/.test(child.nodeName)) rows.push(...([...child.childNodes] as Element[]).filter((r) => r.nodeName === 'TR'));
      }
      const cells = rows.map((tr) =>
        ([...tr.childNodes] as Element[])
          .filter((c) => c.nodeName === 'TD' || c.nodeName === 'TH')
          .map((c) => td.turndown(c.innerHTML).replace(/\s*\n+\s*/g, ' ').replace(/\|/g, '\\|').trim()),
      ).filter((r) => r.length);
      if (!cells.length) return '';
      const width = Math.max(...cells.map((r) => r.length));
      const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] || ' ').join(' | ')} |`;
      const [head, ...body] = cells;
      return `\n\n${[line(head!), line(Array(width).fill('---')), ...body.map(line)].join('\n')}\n\n`;
    },
  });
  td.addRule('enCrypt', { filter: (node) => node.nodeName === 'EN-CRYPT', replacement: () => `*${ENCRYPTED}*` });
  // Evernote 10's checklists: <ul style="--en-todo:true"><li style="--en-checked:true">.
  td.addRule('enChecklist', {
    filter: (node) => node.nodeName === 'LI' && /--en-todo\s*:\s*true/i.test((node.parentNode as Element | null)?.getAttribute?.('style') ?? ''),
    replacement: (content, node) => {
      const checked = /--en-checked\s*:\s*true/i.test((node as Element).getAttribute('style') ?? '');
      const text = content.replace(/^\n+/, '').replace(/\n+$/, '').replace(/\n/gm, '\n  ');
      return `- [${checked ? 'x' : ' '}] ${text}${node.nextSibling ? '\n' : ''}`;
    },
  });
  // Code blocks: a div styled -en-codeblock, one div per line.
  td.addRule('enCodeblock', {
    filter: (node) => node.nodeName === 'DIV' && /-en-codeblock\s*:\s*true/i.test((node as Element).getAttribute('style') ?? ''),
    replacement: (_content, node) => {
      const lines = [...node.childNodes].map((c) => c.textContent ?? '');
      const code = (lines.length ? lines.join('\n') : node.textContent ?? '').replace(/\n+$/, '');
      const fence = code.includes('```') ? '~~~~' : '```';
      return `\n\n${fence}\n${code}\n${fence}\n\n`;
    },
  });
  return td;
}

/** Saves a note's pictures and PDFs (only those its text places, or all if it places none of
 * them), then the note. */
async function saveWrittenNote(title: string, body: string, files: Map<string, Kept>, sourceUrl: string, tagLine: string, folderIds: number[]): Promise<number> {
  const placed = new Set([...body.matchAll(/<en-media\b[^>]*>/gi)].map((m) => (attr(m[0], 'hash') ?? '').toLowerCase()));
  const saved: string[] = [];
  try {
    for (const f of files.values()) {
      if (f.kind === 'picture') {
        f.id = saveAsset(f.content, f.mime);
        setPictureSize(f.id, pictureSize(f.content));
      } else {
        const { text, pages } = await pdfText(Buffer.from(f.content));
        f.id = saveAsset(f.content, 'application/pdf');
        setPdfText(f.id, text, pages);
      }
      saved.push(f.id);
    }
    const used = new Set<string>();
    // Turndown drops empty elements before its rules see them: give Evernote's some content.
    const filled = body.replace(/<(en-media|en-todo|en-crypt)\b([^>]*)>\s*<\/\1>/gi, '<$1$2>x</$1>');
    let md = turndown(files, used).turndown(filled).trim();
    // Files the text doesn't place (Evernote keeps attachments that way sometimes) go at the end.
    const unplaced = [...files.values()].filter((f) => !placed.has(f.ref) && !used.has(f.ref) && f.id);
    const extra = unplaced.map((f) => (f.kind === 'picture' ? `![](asset/${f.id})` : `[${f.name}](asset/${f.id})`));
    if (extra.length) md += `${md ? '\n\n' : ''}${extra.join('\n\n')}`;
    const tail = [sourceUrl && `Source: <${sourceUrl}>`, tagLine].filter(Boolean);
    if (tail.length) md += `${md ? '\n\n' : ''}---\n\n${tail.join('\n\n')}`;
    const id = createNote({ title, note: md, folderIds });
    // Files saved but in the end not named by the note (none, normally).
    deleteUnusedAssets(saved);
    return id;
  } catch (err) {
    deleteUnusedAssets(saved);
    throw err;
  }
}

// --- web clips: the ENML is the saved page -----------------------------------------------------

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Readable text of the clip, for search. */
function plainText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&amp;/gi, '&')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function saveClip(title: string, body: string, files: Map<string, Kept>, sourceUrl: string, tagLine: string, folderIds: number[]): number {
  const used = new Set<string>();
  const html = body
    .replace(/<en-media\b([^>]*)>\s*<\/en-media>/gi, (_m, attrs: string) => {
      const file = files.get((attr(attrs, 'hash') ?? '').toLowerCase());
      if (!file) return '';
      used.add(file.ref);
      if (file.kind === 'pdf') return `<a href="snaffle-asset:${file.ref}">${escapeHtml(file.name)}</a>`;
      const style = attr(attrs, 'style');
      const width = attr(attrs, 'width');
      return `<img src="snaffle-asset:${file.ref}" alt="${escapeHtml(attr(attrs, 'alt') ?? '')}"${style ? ` style="${escapeHtml(style)}"` : ''}${width ? ` width="${escapeHtml(width)}"` : ''}>`;
    })
    .replace(/<en-todo\b([^>]*)>\s*<\/en-todo>/gi, (_m, attrs: string) => `<input type="checkbox" disabled${/^true$/i.test(attr(attrs, 'checked') ?? '') ? ' checked' : ''}>`)
    .replace(/<en-crypt\b[^>]*>\s*<\/en-crypt>/gi, `<p><em>${ENCRYPTED}</em></p>`)
    .replace(/<en-note\b/gi, '<div')
    .replace(/<\/en-note>/gi, '</div>');
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>${html}</body></html>`;
  const assets: UploadedAsset[] = [...files.values()]
    .filter((f) => used.has(f.ref))
    .map((f) => ({ ref: f.ref, url: f.name ? `evernote:${f.name}` : `evernote:${f.ref}`, mime: f.mime, content: f.content }));
  const hero = assets.find((a) => a.mime.startsWith('image/'));
  return createClip({
    url: sourceUrl,
    title,
    note: tagLine,
    folderIds,
    text: plainText(html).slice(0, 2_000_000),
    html: page,
    assets,
    hero: hero ? `snaffle-asset:${hero.ref}` : null,
  });
}
