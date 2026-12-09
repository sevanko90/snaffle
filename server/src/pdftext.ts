import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

// A PDF's words, for search. pdf.js reads it in this process (no native tools, no worker), a
// page at a time; awaiting each page lets other requests run in between.

const MAX_PAGES = 2000;
const MAX_CHARS = 2_000_000;
const MAX_MS = 60_000;

/** "%PDF-" in the first kilobyte (some files have bytes before it). */
export function isPdf(b: Uint8Array): boolean {
  const head = Buffer.from(b.subarray(0, 1024)).toString('latin1');
  return head.includes('%PDF-');
}

/** The PDF's text, one line per line of the page and a blank line between pages, and how many
 * pages it has; empty text if it has none (a scan) or can't be read. Never throws. */
export async function pdfText(content: Uint8Array): Promise<{ text: string; pages: number }> {
  const started = Date.now();
  // pdf.js runs its "worker" in this process. Handing it the worker's code (loaded on first use)
  // spares it looking for a file beside its own: in the bundled server (dist/) there is none.
  const g = globalThis as { pdfjsWorker?: unknown };
  // @ts-expect-error: the worker build has no types
  g.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const task = getDocument({
    data: new Uint8Array(content), // a copy: pdf.js takes ownership of the buffer it's given
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy().catch(() => {});
    return { text: '', pages: 0 };
  }
  const pages: string[] = [];
  let length = 0;
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      if (length > MAX_CHARS || Date.now() - started > MAX_MS) break;
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        text += item.str + (item.hasEOL ? '\n' : '');
      }
      text = text.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
      if (text) pages.push(text);
      length += text.length;
      page.cleanup();
    }
    return { text: pages.join('\n\n').slice(0, MAX_CHARS), pages: doc.numPages };
  } catch {
    return { text: pages.join('\n\n').slice(0, MAX_CHARS), pages: doc.numPages };
  } finally {
    await task.destroy().catch(() => {});
  }
}
