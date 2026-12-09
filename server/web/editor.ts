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
import { uploadConfig } from '@milkdown/kit/plugin/upload';
import { remarkPreserveEmptyLinePlugin } from '@milkdown/kit/preset/commonmark';
import { editorViewCtx } from '@milkdown/kit/core';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import './editor.css';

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
  })().finally(() => {
    saving = null;
  });
  return saving;
}

/** Uploads a picture for the note (saving a new note first); returns its markdown address. */
async function uploadPicture(field: Field, file: File): Promise<string> {
  const form = field.closest('form') as HTMLFormElement;
  if (!noteOf(field).item) await saveNewNote(field, form);
  const body = new FormData();
  body.append('file', file);
  body.append('item', noteOf(field).item);
  const res = await fetch('/assets', { method: 'POST', body });
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !data.id) throw new Error(data.error || 'The picture could not be added.');
  return `asset/${data.id}`;
}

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
      return await uploadPicture(field, file);
    } catch (err) {
      say(field, (err as Error).message);
      throw err;
    }
  };

  const editor = new CrepeBuilder({ root: host, defaultValue: textarea.value, preserveSource: true })
    .addFeature(cursor)
    .addFeature(listItem)
    .addFeature(linkTooltip)
    .addFeature(table)
    .addFeature(toolbar)
    .addFeature(placeholder, { text: 'Write anything…', mode: 'doc' })
    .addFeature(blockEdit, {
      textGroup: { h4: null, h5: null, h6: null },
    })
    .addFeature(imageBlock, {
      onUpload: upload,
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

  // Pictures pasted or dropped into the text: uploaded, then placed as picture blocks (no
  // description: a file name isn't one).
  editor.editor.config((ctx) => {
    ctx.update(uploadConfig.key, (prev) => ({
      ...prev,
      uploader: async (files, schema) => {
        const nodes: ProseNode[] = [];
        for (const file of Array.from(files)) {
          if (!PICTURE.test(file.type)) continue;
          const src = await upload(file).catch(() => '');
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
