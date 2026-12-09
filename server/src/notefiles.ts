// What a note can hold, shared by uploads while editing (routes/web.tsx) and imports (import/enex.ts).

export const NOTE_PICTURE_MB = 20;
export const NOTE_PDF_MB = 50;

/** The picture's type from its first bytes (not what the browser or file says). */
export function pictureType(b: Uint8Array): string | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, j) => b[i + j] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** A PDF's name as its link shows it: the file's name, without what markdown would read. */
export function pdfName(name: string): string {
  const clean = name.replace(/[\[\]\\]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return clean || 'Document.pdf';
}
