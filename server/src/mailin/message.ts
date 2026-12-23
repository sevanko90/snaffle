import type { Attachment, ParsedMail } from 'mailparser';
import TurndownService from 'turndown';
// @ts-expect-error: no types published
import { gfm } from 'turndown-plugin-gfm';
import { createNote } from '../store/items.ts';
import { deleteUnusedAssets, pictureSize, saveAsset, setPdfText, setPictureSize } from '../store/assets.ts';
import { isPdf, pdfText } from '../pdftext.ts';
import { NOTE_PDF_MB, NOTE_PICTURE_MB, pdfName, pictureType } from '../notefiles.ts';
import { fetchPictures, webAddress, type Fetched } from './pictures.ts';

// One email, as a note: its subject the title, its body the text (HTML turned into markdown),
// its pictures and PDFs the note's files, and who sent it and when as a last line. The parts
// here that don't save anything are pure, and tested on their own.

const MB = 1024 * 1024;

// --- is it for us? -------------------------------------------------------------------------------

const ADDRESS_IN = /[^\s<>()",;:@]+@[^\s<>()",;:@]+/g;

/** Every address in some header values, lower case. */
export function addressesIn(values: readonly string[]): string[] {
  return values.flatMap((v) => [...v.matchAll(ADDRESS_IN)].map((m) => m[0].toLowerCase().replace(/\.$/, '')));
}

const RECIPIENT_FIELDS = new Set(['to', 'cc', 'bcc', 'delivered-to', 'x-original-to', 'envelope-to', 'x-delivered-to', 'resent-to']);

/** The values of a message header's recipient fields (folded lines joined). */
export function recipientHeaders(header: string): string[] {
  const out: string[] = [];
  for (const line of header.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = /^([A-Za-z0-9-]+)\s*:(.*)$/.exec(line);
    if (m && RECIPIENT_FIELDS.has(m[1]!.toLowerCase())) out.push(m[2]!.trim());
  }
  return out;
}

/**
 * Whether the address is among the message's recipients (To, Cc, Delivered-To, X-Original-To, …):
 * 'plain', or 'pictures' if it has +p or -p before the @ (fetch the pictures it shows from the
 * web); null if it isn't. The address exactly as set up is always plain, even if it ends in -p.
 */
export function sentTo(address: string, recipientHeaders: readonly string[]): 'plain' | 'pictures' | null {
  const want = address.trim().toLowerCase();
  if (!want) return null;
  const to = addressesIn(recipientHeaders);
  if (to.some((a) => a !== want && a.replace(/[+-]p@/, '@') === want)) return 'pictures';
  return to.includes(want) ? 'plain' : null;
}

// --- may they send? ------------------------------------------------------------------------------

export type SenderCheck = { allowed: true } | { allowed: false; reason: string };

/** Lower-case domain of an address. */
const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase();

/** `d` is the From domain or one above it (DMARC's relaxed alignment). */
const aligned = (fromDomain: string, d: string) => fromDomain === d || fromDomain.endsWith(`.${d}`) || d.endsWith(`.${fromDomain}`);

/**
 * True if the receiving server (the first Authentication-Results header: the one the user's own
 * provider added, on top) vouches that the mail really comes from the From address's domain:
 * DMARC passed, or a DKIM signature of that domain passed.
 */
export function fromAuthenticated(from: string, authResults: readonly string[]): boolean {
  const top = authResults[0];
  if (!top) return false;
  const domain = domainOf(from);
  for (const part of top.split(';').map((p) => p.trim().toLowerCase())) {
    const dmarc = /^dmarc\s*=\s*pass\b/.exec(part);
    if (dmarc) {
      const hf = /header\.from\s*=\s*([^\s;]+)/.exec(part)?.[1];
      if (!hf || aligned(domain, hf)) return true;
    }
    if (/^dkim\s*=\s*pass\b/.test(part)) {
      const d = /header\.(?:d|i)\s*=\s*@?([^\s;]+)/.exec(part)?.[1];
      if (d && aligned(domain, domainOf(`x@${d}`))) return true;
    }
  }
  return false;
}

/** Whether the From address is on the list (address or @domain), and the provider vouches for it. */
export function checkSender(from: string, allowed: readonly string[], authResults: readonly string[]): SenderCheck {
  if (!allowed.length) return { allowed: true };
  const addr = from.toLowerCase();
  const listed = allowed.some((a) => (a.startsWith('@') ? addr.endsWith(a) : a === addr));
  if (!listed) return { allowed: false, reason: `${from || 'an unknown sender'} isn't an allowed sender` };
  if (!authResults.length) return { allowed: false, reason: `the mailbox doesn't say whether mail from ${from} is genuine (no Authentication-Results header), so allowed senders can't be checked` };
  if (!fromAuthenticated(from, authResults)) return { allowed: false, reason: `mail from ${from} didn't pass the mail provider's checks (DMARC/DKIM), so it may not be from them` };
  return { allowed: true };
}

// --- title and sender ----------------------------------------------------------------------------

/** The subject without Fwd:, Fw:, Re: and the like in front. */
export function noteTitle(subject: string | undefined): string {
  let s = (subject ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 5; i++) {
    const next = s.replace(/^(fwd?|fw|re|aw|wg|tr|rv|vs|sv|doorst)\s*(\[\d+\])?\s*:\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.slice(0, 500) || 'Email';
}

export type Forwarded = { from: string; date: string };

/**
 * The sender and date of a forwarded message, from the block mail apps put above it
 * ("---------- Forwarded message ---------", "Begin forwarded message:", Outlook's
 * "From: … Sent: …"); null if the text has none.
 */
export function forwardedFrom(text: string): Forwarded | null {
  const marker = /(-{3,}\s*(forwarded message|original message)\s*-{3,}|begin forwarded message:|^_{10,}\s*$)/im.exec(text);
  const block = (marker ? text.slice(marker.index + marker[0].length) : text).split('\n').slice(0, 15).join('\n');
  const from = /^\s*>?\s*\*?(from|von|de)\*?\s*:\s*(.+)$/im.exec(block)?.[2]?.trim();
  if (!from || (!marker && !/^\s*>?\s*\*?(sent|date)\*?\s*:/im.test(block))) return null;
  const date = /^\s*>?\s*\*?(date|sent|datum|gesendet|envoyé)\*?\s*:\s*(.+)$/im.exec(block)?.[2]?.trim() ?? '';
  return { from: from.replace(/\*+/g, '').replace(/\s+/g, ' '), date: date.replace(/\*+/g, '').replace(/\s+/g, ' ') };
}

// --- body ----------------------------------------------------------------------------------------

/** A file placed in the text, found by its cid: */
type Inline = { md: string; used: boolean };

// The DOM turndown parses into (domino) is minimal: walk child nodes rather than query.
const childElements = (n: Node) => Array.from(n.childNodes).filter((c): c is Element => c.nodeType === 1);
const cellsOf = (tr: Element) => childElements(tr).filter((c) => c.nodeName === 'TD' || c.nodeName === 'TH');

/** The table's own rows (not those of tables inside it). */
function rowsOf(table: Element): Element[] {
  const rows: Element[] = [];
  for (const c of childElements(table)) {
    if (c.nodeName === 'TR') rows.push(c);
    else if (/^(THEAD|TBODY|TFOOT)$/.test(c.nodeName)) rows.push(...childElements(c).filter((r) => r.nodeName === 'TR'));
  }
  return rows;
}

function hasTableInside(n: Node): boolean {
  return childElements(n).some((c) => c.nodeName === 'TABLE' || hasTableInside(c));
}

/** Layout tables (nested, or of single cells) are only boxes: their cells become paragraphs. A
 * table of data becomes a markdown table, its first row the heading. */
function isLayoutTable(table: Element): boolean {
  if (hasTableInside(table)) return true;
  const rows = rowsOf(table);
  return rows.length === 0 || rows.every((r) => cellsOf(r).length < 2);
}

/** Marked as too small to see, or hidden: a tracking pixel or a spacer. */
function isHiddenPicture(img: Element): boolean {
  const tiny = (v: string | null | undefined) => /^\s*[0-2](\.\d+)?\s*(px)?\s*$/i.test(v ?? '');
  const styleOf = (el: Element) => el.getAttribute('style') ?? '';
  if (tiny(img.getAttribute('width')) || tiny(img.getAttribute('height'))) return true;
  if ([...styleOf(img).matchAll(/(?:^|;)\s*(?:width|height)\s*:([^;!]*)/gi)].some((m) => tiny(m[1]))) return true;
  for (let n: Node | null = img; n && n.nodeType === 1; n = n.parentNode) {
    if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(styleOf(n as Element))) return true;
  }
  return false;
}

/** The markdown for a picture on another site, or null to keep only its description. */
type RemotePicture = (address: string) => string | null;

function turndown(inline: Map<string, Inline>, remote?: RemotePicture): TurndownService {
  const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', hr: '---' });
  td.use(gfm);
  td.remove(['style', 'script', 'head', 'title', 'meta', 'link']);
  // Pictures: the email's own (cid:) become the note's. Those on other sites never stay as links
  // (showing the note would tell the sender): `remote` has fetched them, or only their
  // description is kept.
  td.addRule('img', {
    filter: 'img',
    replacement: (_c, node) => {
      const el = node as Element;
      const src = (el.getAttribute('src') ?? '').trim();
      if (/^cid:/i.test(src)) {
        const file = inline.get(src.slice(4).replace(/^<|>$/g, '').toLowerCase());
        if (file) {
          file.used = true;
          return file.md;
        }
        return '';
      }
      const address = remote && !isHiddenPicture(el) ? webAddress(src) : null;
      const md = address ? remote!(address) : null;
      if (md !== null) return md;
      const alt = (el.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim();
      return alt ? `[${alt.replace(/[\[\]]/g, '')}]` : '';
    },
  });
  td.addRule('table', {
    filter: 'table',
    replacement: (content, node) => {
      const table = node as Element;
      if (isLayoutTable(table)) return `\n\n${content}\n\n`;
      const cells = rowsOf(table)
        .map((tr) => cellsOf(tr).map((c) => td.turndown(c.innerHTML).replace(/\s*\n+\s*/g, ' ').replace(/\|/g, '\\|').trim()))
        .filter((r) => r.some(Boolean));
      if (!cells.length) return '';
      const width = Math.max(...cells.map((r) => r.length));
      const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] || ' ').join(' | ')} |`;
      const [head, ...body] = cells;
      return `\n\n${[line(head!), line(Array(width).fill('---')), ...body.map(line)].join('\n')}\n\n`;
    },
  });
  // Cells of a layout table: each its own paragraph.
  td.addRule('cell', {
    filter: (node) => node.nodeName === 'TD' || node.nodeName === 'TH',
    replacement: (content) => `\n\n${content.trim()}\n\n`,
  });
  td.addRule('row', { filter: 'tr', replacement: (content) => content });
  td.addRule('section', { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content });
  // Links to the sender's tracking redirects are still links: the note's reader opens them
  // only by clicking.
  return td;
}

/** The body as markdown: the HTML part if there is one, else the text part. */
export function bodyMarkdown(mail: Pick<ParsedMail, 'html' | 'textAsHtml' | 'text'>, inline: Map<string, Inline> = new Map(), remote?: RemotePicture): string {
  const html = typeof mail.html === 'string' && mail.html.trim() ? mail.html : mail.textAsHtml || '';
  if (!html.trim()) return (mail.text ?? '').trim();
  return turndown(inline, remote)
    .turndown(html)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[ \t]+$/gm, '')
    .trim();
}

/** The web addresses of the pictures the email shows from other sites, hidden ones left out. */
export function remotePictures(mail: Pick<ParsedMail, 'html' | 'textAsHtml' | 'text'>): string[] {
  const found = new Set<string>();
  bodyMarkdown(mail, new Map(), (address) => {
    found.add(address);
    return null;
  });
  return [...found];
}

// --- saving --------------------------------------------------------------------------------------

export type SavedMail = { itemId: number; title: string; problems: string[] };

const sizeText = (bytes: number) => (bytes >= MB ? `${Math.round(bytes / MB)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const fileLabel = (a: Attachment) => a.filename || a.contentType || 'a file';

/** "Name <a@b.c>" or the address alone. */
export function senderText(mail: Pick<ParsedMail, 'from'>): string {
  const v = mail.from?.value[0];
  if (!v) return '';
  return v.name && v.address ? `${v.name} <${v.address}>` : v.address || v.name || '';
}

/**
 * Saves the email as a note (as the current user) in the given folders. With `pictures`, those it
 * shows from the web are fetched and become the note's own (`fetcher` is replaced in tests).
 */
export async function saveMail(
  mail: ParsedMail,
  folderIds: number[],
  { pictures = false, fetcher = fetchPictures }: { pictures?: boolean; fetcher?: (addresses: string[]) => Promise<Fetched> } = {},
): Promise<SavedMail> {
  const title = noteTitle(mail.subject);
  const problems: string[] = [];
  const saved: string[] = [];
  const inline = new Map<string, Inline>();
  const files: { md: string; cid: string | null }[] = [];
  try {
    for (const a of mail.attachments) {
      const content = a.content;
      const picture = pictureType(content);
      let md: string | null = null;
      if (picture) {
        if (content.length > NOTE_PICTURE_MB * MB) problems.push(`${fileLabel(a)} (${sizeText(content.length)}) is over the ${NOTE_PICTURE_MB} MB limit for pictures and was left out.`);
        else {
          const id = saveAsset(content, picture);
          setPictureSize(id, pictureSize(content));
          saved.push(id);
          md = `![](asset/${id})`;
        }
      } else if (isPdf(content)) {
        if (content.length > NOTE_PDF_MB * MB) problems.push(`${fileLabel(a)} (${sizeText(content.length)}) is over the ${NOTE_PDF_MB} MB limit and was left out.`);
        else {
          const { text, pages } = await pdfText(content);
          const id = saveAsset(content, 'application/pdf');
          setPdfText(id, text, pages);
          saved.push(id);
          md = `[${pdfName(a.filename || 'Document.pdf')}](asset/${id})`;
        }
      } else if (a.contentDisposition === 'attachment' || a.filename) {
        problems.push(`${fileLabel(a)} was left out: notes hold pictures and PDFs.`);
      }
      if (!md) continue;
      const cid = a.contentId?.replace(/^<|>$/g, '').toLowerCase() ?? null;
      if (cid) inline.set(cid, { md, used: false });
      files.push({ md, cid });
    }

    const placed = new Map<string, string>();
    if (pictures) {
      let failed = 0;
      for (const [address, got] of await fetcher(remotePictures(mail))) {
        if (got === 'pixel') placed.set(address, '');
        else if (got === 'failed') failed++;
        else {
          const id = saveAsset(got, pictureType(got)!);
          setPictureSize(id, pictureSize(got));
          saved.push(id);
          placed.set(address, `![](asset/${id})`);
        }
      }
      if (failed) problems.push(`${failed} ${failed === 1 ? 'picture' : 'pictures'} from the web couldn't be fetched.`);
    }

    let md = bodyMarkdown(mail, inline, (address) => placed.get(address) ?? null);
    // Attachments, and pictures the text didn't place, go after the text.
    const rest = files.filter((f) => !f.cid || !inline.get(f.cid)?.used).map((f) => f.md);
    if (rest.length) md += `${md ? '\n\n' : ''}${rest.join('\n\n')}`;

    const fwd = forwardedFrom(mail.text || md);
    const sender = fwd?.from || senderText(mail);
    const date = fwd?.date || (mail.date ? mail.date.toUTCString() : '');
    const tail = [sender && `Email from: ${sender.replace(/</g, '&lt;')}`, date && `Sent: ${date}`, ...problems.map((p) => `Not saved: ${p}`)].filter(Boolean);
    if (tail.length) md += `${md ? '\n\n' : ''}---\n\n${tail.join('\n\n')}`;

    const itemId = createNote({ title, note: md, folderIds });
    deleteUnusedAssets(saved); // any saved but not named (none, normally)
    return { itemId, title, problems };
  } catch (err) {
    deleteUnusedAssets(saved);
    throw err;
  }
}
