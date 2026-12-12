// The formatted (WYSIWYG) note editor: Milkdown's Crepe, with only the parts notes use. Loaded by
// app.js when a note is edited, and on New note. The note is still markdown: the editor writes it
// into the note's textarea, which the form posts as before, and which the Markdown switch shows.
import { CrepeBuilder } from '@milkdown/crepe/builder';
import { blockEdit } from '@milkdown/crepe/feature/block-edit';
import { cursor } from '@milkdown/crepe/feature/cursor';
import { imageBlock } from '@milkdown/crepe/feature/image-block';
import { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
import { listItem } from '@milkdown/crepe/feature/list-item';
import { placeholder } from '@milkdown/crepe/feature/placeholder';
import { table } from '@milkdown/crepe/feature/table';
import { toolbar } from '@milkdown/crepe/feature/toolbar';
import { linkTooltipAPI } from '@milkdown/kit/component/link-tooltip';
import { uploadConfig } from '@milkdown/kit/plugin/upload';
import { clearTextInCurrentBlockCommand, linkSchema, remarkPreserveEmptyLinePlugin } from '@milkdown/kit/preset/commonmark';
import { commandsCtx, editorViewCtx } from '@milkdown/kit/core';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { findLinks, unescapeAddresses } from '../src/views/links.ts';
import './editor.css';

// Material Symbols "link" (Apache 2.0), as Crepe's own menu icons are.
// Web addresses become links as they are typed (on the space or Enter after them) or pasted, as
// they do when the note is read. Without this an address stays plain text, which markdown saves
// as "https\://…" so that it isn't read as a link.
const autoLink = $prose((ctx) => {
  const linkAt = (view: EditorView, pos: number) => {
    const $pos = view.state.doc.resolve(pos);
    if (!$pos.parent.isTextblock || $pos.parent.type.spec.code) return;
    const before = $pos.parent.textBetween(0, $pos.parentOffset, undefined, '\ufffc');
    const last = findLinks(before).at(-1);
    // The address must end at the cursor, give or take the punctuation after it.
    if (!last || !/^[.,;:!?'")\]}*_]*$/.test(before.slice(last[1]))) return;
    const from = $pos.start() + last[0];
    const to = $pos.start() + last[1];
    const link = linkSchema.type(ctx);
    if (view.state.doc.rangeHasMark(from, to, link)) return;
    view.dispatch(view.state.tr.addMark(from, to, link.create({ href: last[2] })));
  };
  return new Plugin({
    props: {
      handleTextInput(view, from, _to, text) {
        if (/^\s$/.test(text)) linkAt(view, from);
        return false;
      },
      handleKeyDown(view, event) {
        if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey && view.state.selection.empty) {
          linkAt(view, view.state.selection.from);
        }
        return false;
      },
      handlePaste(view, event) {
        const text = event.clipboardData?.getData('text/plain').trim() ?? '';
        const [only] = findLinks(text);
        if (!only || only[0] !== 0 || only[1] !== text.length || /\s/.test(text)) return false;
        const link = linkSchema.type(ctx).create({ href: only[2] });
        const { from, to, empty } = view.state.selection;
        const tr = empty
          ? view.state.tr.insert(from, view.state.schema.text(text, [link]))
          : view.state.tr.addMark(from, to, link);
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    },
  });
});

const LINK_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M17 7h-4v2h4c1.65 0 3 1.35 3 3s-1.35 3-3 3h-4v2h4c2.76 0 5-2.24 5-5s-2.24-5-5-5zm-6 8H7c-1.65 0-3-1.35-3-3s1.35-3 3-3h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-2zm-3-4h8v2H8z"/></svg>';
// Lucide "file-text" (ISC), filled like Crepe's own menu icons are drawn.
const PDF_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>';
const NOTE_ASSET = /^asset\/([0-9a-f]{64})$/;
const PICTURE = /^image\/(png|jpeg|gif|webp)$/;

type Field = HTMLElement & { snaffleEditor?: CrepeBuilder };

/** The note's item id and file address, once it exists (New note gets them on its first picture). */
function noteOf(field: Field) {
  return { item: field.dataset.item || '', assetBase: field.dataset.assetBase || '' };
}

let saving: Promise<void> | null = null;

/**
 * New note: saves the note as it stands, so a picture can belong to it. The page then carries on
 * as that note's page (same form, now posting to the note).
 */
function saveNewNote(field: Field, form: HTMLFormElement): Promise<void> {
  saving ??= (async () => {
    const res = await fetch('/notes', { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('The note could not be saved.');
    const note = (await res.json()) as { id: number; url: string; assetBase: string };
    field.dataset.item = String(note.id);
    field.dataset.assetBase = note.assetBase;
    form.action = note.url;
    // The note's form sends its folders this way (they were saved with the note just now).
    if (!form.querySelector('input[name="folders_sent"]')) {
      form.insertAdjacentHTML('beforeend', '<input type="hidden" name="folders_sent" value="1">');
    }
    history.replaceState(null, '', note.url);
    // It's a note now (pictures belong to notes): no web address, so it can't become a bookmark.
    form.querySelector('[data-note-address]')?.remove();
    const save = form.querySelector<HTMLButtonElement>('[data-note-save]');
    if (save) save.textContent = 'Save note';
  })().finally(() => {
    saving = null;
  });
  return saving;
}

/** Uploads a picture or PDF for the note (saving a new note first); returns its markdown address
 * and, for a PDF, the name its link shows. */
async function uploadFile(field: Field, file: File): Promise<{ src: string; name: string }> {
  const form = field.closest('form') as HTMLFormElement;
  if (!noteOf(field).item) await saveNewNote(field, form);
  const body = new FormData();
  body.append('file', file);
  body.append('item', noteOf(field).item);
  const res = await fetch('/assets', { method: 'POST', body });
  const data = (await res.json().catch(() => ({}))) as { id?: string; name?: string; error?: string };
  if (!res.ok || !data.id) throw new Error(data.error || 'The file could not be added.');
  return { src: `asset/${data.id}`, name: data.name || file.name };
}

const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

function say(field: Field, message: string) {
  const line = field.querySelector<HTMLElement>('.md-error');
  if (line) line.textContent = message;
}

export async function mount(field: Field) {
  if (field.snaffleEditor) return field.snaffleEditor;
  const textarea = field.querySelector<HTMLTextAreaElement>('textarea.md-source')!;
  const host = document.createElement('div');
  host.className = 'md-editor md';
  textarea.before(host);

  const upload = async (file: File) => {
    say(field, '');
    try {
      return await uploadFile(field, file);
    } catch (err) {
      say(field, (err as Error).message);
      throw err;
    }
  };
  // The picture block's own upload wants just the address.
  const uploadPicture = async (file: File) => (await upload(file)).src;

  const editor = new CrepeBuilder({ root: host, defaultValue: unescapeAddresses(textarea.value), preserveSource: true })
    .addFeature(cursor)
    .addFeature(listItem)
    .addFeature(linkTooltip)
    .addFeature(table)
    .addFeature(toolbar)
    .addFeature(placeholder, { text: 'Write anything…', mode: 'doc' })
    .addFeature(blockEdit, {
      textGroup: { h4: null, h5: null, h6: null },
      // A link from the / menu: "link" goes in, selected, and the link box opens for its address
      // (the same box as the formatting bar's link button, which needs text to hang the link on).
      buildMenu: (builder) => {
        builder.getGroup('text').addItem('link', {
          label: 'Link',
          icon: LINK_ICON,
          onRun: (ctx) => {
            ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
            const view = ctx.get(editorViewCtx);
            const from = view.state.selection.from;
            const tr = view.state.tr.insertText('link', from);
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from, from + 4)));
            view.focus();
            ctx.get(linkTooltipAPI.key).addLink(from, from + 4);
          },
        });
        // A PDF from the / menu: choose one, and its link (a chip) goes where the / was.
        builder.getGroup('advanced').addItem('pdf', {
          label: 'PDF',
          icon: PDF_ICON,
          onRun: (ctx) => {
            ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
            const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/pdf,.pdf' });
            input.addEventListener('change', async () => {
              const file = input.files?.[0];
              if (!file) return;
              const pdf = await upload(file).catch(() => null);
              if (!pdf) return;
              const view = ctx.get(editorViewCtx);
              const link = linkSchema.type(ctx).create({ href: pdf.src });
              const { from } = view.state.selection;
              view.dispatch(view.state.tr.insert(from, view.state.schema.text(pdf.name, [link])).scrollIntoView());
              view.focus();
            });
            input.click();
          },
        });
      },
    })
    .addFeature(imageBlock, {
      onUpload: uploadPicture,
      // Shown through the note's own file route; a picture from anywhere else isn't loaded.
      proxyDomURL: (url: string) => {
        const id = NOTE_ASSET.exec(url)?.[1];
        return id && noteOf(field).assetBase ? `${noteOf(field).assetBase}asset/${id}` : '';
      },
      blockUploadButton: 'Upload picture',
      blockUploadPlaceholderText: 'or paste or drop one here',
      blockCaptionPlaceholderText: 'Caption',
      inlineUploadButton: 'Upload',
      inlineUploadPlaceholderText: 'or paste or drop one here',
    });

  // An empty line would be saved as a literal "<br />", which notes (no raw HTML) show as text.
  // Without this, empty lines simply aren't kept, as in any markdown.
  editor.editor.remove(remarkPreserveEmptyLinePlugin);
  editor.editor.use(autoLink);

  // Pictures pasted or dropped into the text: uploaded, then placed as picture blocks (no
  // description: a file name isn't one).
  editor.editor.config((ctx) => {
    ctx.update(uploadConfig.key, (prev) => ({
      ...prev,
      uploader: async (files, schema) => {
        const nodes: ProseNode[] = [];
        for (const file of Array.from(files)) {
          if (isPdf(file)) {
            // A PDF: a link to it, which the note shows as a chip.
            const pdf = await upload(file).catch(() => null);
            const link = pdf && schema.marks.link?.create({ href: pdf.src });
            const node = link && schema.nodes.paragraph?.create(null, schema.text(pdf.name, [link]));
            if (node) nodes.push(node);
            continue;
          }
          if (!PICTURE.test(file.type)) continue;
          const src = await uploadPicture(file).catch(() => '');
          const node = src && schema.nodes['image-block']?.createAndFill({ src, ratio: 1 });
          if (node) nodes.push(node);
        }
        return nodes;
      },
    }));
  });

  editor.on((api) => {
    api.markdownUpdated((_ctx, markdown) => {
      textarea.value = markdown;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  await editor.create();
  field.snaffleEditor = editor;
  field.dataset.mode = 'formatted';

  // The caption button shows the caption field: put the cursor in it, so typing goes there
  // rather than replacing the (selected) picture.
  host.addEventListener('click', (event) => {
    const button = (event.target as Element).closest?.('.milkdown-image-block .operation-item');
    if (!button) return;
    setTimeout(() => button.closest('.milkdown-image-block')?.querySelector<HTMLInputElement>('.caption-input')?.focus(), 0);
  });

  // Enter in a caption ends it and goes back to the text after the picture. Left alone, the
  // browser would submit the form, as Enter does in any field. (The caption is kept on blur.)
  host.addEventListener(
    'keydown',
    (event) => {
      const input = event.target as HTMLElement;
      if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.isComposing || !input.matches?.('.caption-input')) return;
      event.preventDefault();
      event.stopPropagation();
      input.blur();
      const block = input.closest('.milkdown-image-block');
      editor.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        if (!block) return view.focus();
        let pos = view.posAtDOM(block, 0);
        if (view.state.doc.nodeAt(pos)?.type.name !== 'image-block') pos -= 1;
        const node = view.state.doc.nodeAt(pos);
        if (node?.type.name !== 'image-block') return view.focus();
        let tr = view.state.tr;
        const after = pos + node.nodeSize;
        // A picture at the very end gets an empty line after it to type into.
        if (after >= tr.doc.content.size) tr = tr.insert(after, view.state.schema.nodes.paragraph!.create());
        view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView());
        view.focus();
      });
    },
    true,
  );

  // Saving always posts what the editor holds, including a caption still being typed.
  field.closest('form')?.addEventListener(
    'submit',
    () => {
      const active = document.activeElement as HTMLElement | null;
      if (active?.matches('.caption-input') && host.contains(active)) active.blur();
      if (field.dataset.mode === 'formatted') textarea.value = editor.getMarkdown();
    },
    true,
  );
  return editor;
}

/** The Formatted / Markdown switch: the source in the textarea, or the formatted editor. */
export function setMode(field: Field, mode: 'formatted' | 'markdown') {
  const editor = field.snaffleEditor;
  const textarea = field.querySelector<HTMLTextAreaElement>('textarea.md-source')!;
  if (!editor || field.dataset.mode === mode) return;
  if (mode === 'markdown') textarea.value = editor.getMarkdown();
  else editor.setMarkdown(textarea.value);
  field.dataset.mode = mode;
  (mode === 'markdown' ? textarea : field.querySelector<HTMLElement>('.ProseMirror'))?.focus();
}
