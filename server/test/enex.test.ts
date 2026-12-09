// Evernote import (src/import/enex.ts), against a throwaway data folder and user.
// Run: npm test -w server

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-test-'));
process.env.DATA_DIR = dataDir;
process.env.ENCRYPTION_KEY = 'unit-tests-only-insecure-key-not-for-real-use';

const { createUser } = await import('../src/auth/users.ts');
const { runAs, udb } = await import('../src/userdata.ts');
const { importEnex, ENCRYPTED } = await import('../src/import/enex.ts');
const { createFolder } = await import('../src/store/folders.ts');
const { getItem } = await import('../src/store/items.ts');

let userId = 0;
before(async () => {
  userId = (await createUser('importer', 'a long enough password')).id;
});
after(() => rmSync(dataDir, { recursive: true, force: true }));

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');
const b64 = (b: Buffer) => b.toString('base64').replace(/(.{76})/g, '$1\n');
const resource = (b: Buffer, mime: string, name: string) =>
  `<resource><data encoding="base64">\n${b64(b)}\n</data><mime>${mime}</mime><resource-attributes><file-name>${name}</file-name></resource-attributes></resource>`;
const enml = (body: string) =>
  `<![CDATA[<?xml version="1.0" encoding="UTF-8" standalone="no"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note>${body}</en-note>]]>`;
const enex = (notes: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n<en-export application="Evernote">${notes}</en-export>`;

/** Sent in small pieces, as an upload arrives. */
async function* chunks(text: string, size = 1000) {
  const bytes = Buffer.from(text, 'utf8');
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

// A JPEG as Evernote's iPhone app (Skitch) saves it: its data goes on after the picture's end
// marker, and the note's en-media gives a size that isn't the picture's.
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9]),
  Buffer.from('\0\0\0\0skMf{"type":"Document"}\0\0skitch'),
]);

// A small PDF whose one page says "Warranty ZX-4471".
function pdf(): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = 'BT /F1 18 Tf 20 100 Td (Warranty ZX-4471) Tj ET';
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('a written note: formatting, picture, PDF, checklists, table, encrypted text, tags, dates', async () => {
  const PDF = pdf();
  const AUDIO = Buffer.from('RIFF0000WAVEfmt not really audio');
  const note = `<note><title>Boiler &amp; kitchen</title><created>20230622T103810Z</created><updated>20230701T090000Z</updated>
    <tag>house</tag><tag>boiler &amp; heating</tag><note-attributes><source>mobile.iphone</source></note-attributes>
    <content>${enml(`<h2>Boiler</h2><div>Fitted <b>3 March</b>, see <a href="https://example.com/boiler">maker</a>.</div>
      <div><en-todo checked="true"/>Register warranty</div>
      <ul style="--en-todo:true;"><li style="--en-checked:false;"><div>Check pressure</div></li></ul>
      <table><tr><td>Part</td><td>Code</td></tr><tr><td>Pump | main</td><td>ZX-1</td></tr></table>
      <en-media hash="${md5(JPEG)}" type="image/jpeg" style="--en-naturalWidth:2644; --en-naturalHeight:4032;"/>
      <div><en-media hash="${md5(PDF)}" type="application/pdf"/></div>
      <en-crypt cipher="AES" length="128">c2VjcmV0</en-crypt>
      <div><en-media hash="${md5(AUDIO)}" type="audio/wav"/></div>`)}</content>
    ${resource(JPEG, 'image/jpeg', 'Snapshot.jpg')}${resource(PDF, 'application/pdf', 'Boiler [warranty].pdf')}${resource(AUDIO, 'audio/wav', 'memo.wav')}</note>`;

  await runAs(userId, async () => {
    const folder = createFolder('Kitchen');
    const result = await importEnex(chunks(enex(note)), [folder.id]);
    assert.equal(result.notes, 1);
    assert.equal(result.clips, 0);
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0]!.reasons.join(' '), /memo\.wav.*left out/);
    assert.match(result.problems[0]!.reasons.join(' '), /encrypted/i);

    const { id } = udb().prepare("SELECT id FROM items WHERE title = 'Boiler & kitchen'").get() as { id: number };
    const item = getItem(id)!;
    const md = item.note;
    assert.equal(item.kind, 'note');
    assert.equal(item.created_at, Date.UTC(2023, 5, 22, 10, 38, 10) / 1000);
    assert.equal(item.updated_at, Date.UTC(2023, 6, 1, 9, 0, 0) / 1000);
    assert.match(md, /^## Boiler/);
    assert.match(md, /Fitted \*\*3 March\*\*, see \[maker\]\(https:\/\/example\.com\/boiler\)\./);
    assert.match(md, /- \[x\] Register warranty/);
    assert.match(md, /- \[ \] Check pressure/);
    assert.match(md, /\| Part \| Code \|\n\| --- \| --- \|\n\| Pump \\\| main \| ZX-1 \|/);
    assert.match(md, /!\[\]\(asset\/[0-9a-f]{64}\)/);
    assert.match(md, /\[Boiler warranty\.pdf\]\(asset\/[0-9a-f]{64}\)/);
    assert.ok(md.includes(`*${ENCRYPTED}*`));
    assert.ok(md.endsWith('---\n\nImported tags from Evernote: house, boiler & heating'));
    // The picture is kept byte for byte, trailing data and all; the PDF's words are searchable.
    const files = udb().prepare('SELECT a.mime, a.bytes FROM item_assets ia JOIN assets a ON a.id = ia.asset_id WHERE ia.item_id = ? ORDER BY a.mime').all(id);
    assert.deepEqual(files, [{ mime: 'application/pdf', bytes: PDF.length }, { mime: 'image/jpeg', bytes: JPEG.length }]);
    assert.match(item.text, /ZX-4471/);
    const folders = udb().prepare('SELECT folder_id FROM item_folders WHERE item_id = ?').all(id);
    assert.deepEqual(folders, [{ folder_id: folder.id }]);
  });
});

test('a web clip becomes a clip with its saved page; tags go in its note', async () => {
  const note = `<note><title>An article</title><created>20220101T120000Z</created><tag>reading</tag>
    <note-attributes><source>web.clip7</source><source-url>https://example.com/article</source-url></note-attributes>
    <content>${enml(`<div><h1>An article</h1><p>Clipped &amp; kept.</p><en-media hash="${md5(JPEG)}" type="image/jpeg"/></div>`)}</content>
    ${resource(JPEG, 'image/jpeg', 'photo.jpg')}</note>`;
  await runAs(userId, async () => {
    const result = await importEnex(chunks(enex(note)), []);
    assert.deepEqual({ notes: result.notes, clips: result.clips, problems: result.problems.length }, { notes: 0, clips: 1, problems: 0 });
    const { id } = udb().prepare("SELECT id FROM items WHERE title = 'An article'").get() as { id: number };
    const item = getItem(id)!;
    assert.equal(item.kind, 'clip');
    assert.equal(item.url, 'https://example.com/article');
    assert.equal(item.note, 'Imported tags from Evernote: reading');
    assert.match(item.text, /Clipped & kept\./);
    assert.ok(item.page_file && item.hero_asset);
  });
});

test("a file that isn't an Evernote export is refused", async () => {
  await runAs(userId, async () => {
    await assert.rejects(importEnex(chunks('<?xml version="1.0"?><html><body>no</body></html>'), []), /isn't an Evernote export/);
  });
});
