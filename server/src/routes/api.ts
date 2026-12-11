import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { config } from '../config.ts';
import { VERSION } from '../log.ts';
import type { Env } from '../auth/middleware.ts';
import { requireApiToken } from '../auth/middleware.ts';
import { checkCredentials, createApiToken, deleteApiTokenByValue } from '../auth/users.ts';
import { clearFailures, isLockedOut, recordFailure } from '../auth/throttle.ts';
import { createClip, findClipsOfUrl, getItem, type MissingAsset, type UploadedAsset } from '../store/items.ts';
import { setPdfText } from '../store/assets.ts';
import { isPdf, pdfText } from '../pdftext.ts';
import { createFolder, folderUsage, listFolders } from '../store/folders.ts';
import { parseFolderId } from './helpers.ts';
import { cleanUrl } from '../urlkey.ts';

// JSON API used by the browser extension. Authenticated with a bearer token, never cookies,
// so allowing cross-origin calls from extension pages is safe.
export const apiRoutes = new Hono<Env>();

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

apiRoutes.post('/auth/token', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const username = str(body.username, 64).trim();
  const key = `user:${username.toLowerCase()}`;
  if (isLockedOut(key)) return c.json({ error: 'Too many failed attempts. Wait 15 minutes.' }, 429);
  const user = await checkCredentials(username, str(body.password, 1024));
  if (!user) {
    recordFailure(key);
    return c.json({ error: 'Wrong username or password.' }, 401);
  }
  clearFailures(key);
  return c.json({ token: createApiToken(user.id, str(body.name, 80) || 'Browser extension'), username: user.username });
});

apiRoutes.use('/*', async (c, next) => {
  if (c.req.path === '/api/auth/token') return next();
  return requireApiToken(c, next);
});

// features: what the extension may rely on. "stylesheet-files": stylesheets sent as files may
// refer to the clip's other files (fonts, images), which the server resolves (Server 0.2.9).
// "several-folders": a clip can be saved into several folders (meta.folderIds), and earlier clips
// list theirs (folders) (Server 0.3.0). "pdf-clips": a tab showing a PDF can be clipped, the PDF
// sent as one of the files and named by meta.pdf.
apiRoutes.get('/me', (c) =>
  c.json({ username: c.var.user.username, version: VERSION, features: ['stylesheet-files', 'several-folders', 'pdf-clips'] }),
);

apiRoutes.post('/auth/logout', (c) => {
  const token = (c.req.header('Authorization') ?? '').slice(7).trim();
  deleteApiTokenByValue(token);
  return c.json({ ok: true });
});

// count, lastUsed (unix seconds, or null) and, with ?site=<host>, siteClips: for the popup's
// suggestions (Server 0.5.0; older extensions ignore them).
apiRoutes.get('/folders', (c) => {
  const site = c.req.query('site')?.toLowerCase().replace(/^www\./, '') || undefined;
  const usage = folderUsage(site);
  return c.json(
    listFolders().map((t) => {
      const u = usage.get(t.id);
      return {
        id: t.id, name: t.name, color: t.color, icon: t.icon, count: t.item_count, shared: !!t.shared, lastUsed: u?.lastUsed ?? null,
        ...(site ? { siteClips: u?.siteClips ?? 0 } : {}),
      };
    }),
  );
});

apiRoutes.post('/folders', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const folder = createFolder(str(body.name, 120), '', { color: body.color, icon: body.icon });
    return c.json({ id: folder.id, name: folder.name, color: folder.color, icon: folder.icon });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

// Earlier clips of a page, so the popup can say "already clipped". Absent before server 0.2.1:
// the extension ignores a 404.
apiRoutes.get('/clips', (c) => {
  const url = str(c.req.query('url'), 8192);
  if (!/^https?:\/\//i.test(url)) return c.json({ error: 'A page address (url) is required.' }, 400);
  const found = findClipsOfUrl(url);
  const clips = found.clips.map((r) => ({
    id: r.id,
    url: `${config.origin}/items/${r.id}`,
    createdAt: r.created_at,
    folders: r.folders,
    folder: r.folders[0] ?? null, // the one folder, for extensions before 0.4.0
  }));
  return c.json({ count: found.count, clips });
});

apiRoutes.post(
  '/clips',
  bodyLimit({
    maxSize: config.maxClipBytes,
    onError: (c) => c.json({ error: `Page is too large to save (limit ${config.maxClipBytes / 1024 / 1024} MB).` }, 413),
  }),
  async (c) => {
    // multipart/form-data: "meta" (JSON), "html" (the snapshot), and one file part per archived
    // file named "asset:<ref>", matching the "snaffle-asset:<ref>" placeholders in the html.
    let meta: Record<string, unknown>;
    let html: string | null = null;
    const assets: UploadedAsset[] = [];
    const type = c.req.header('Content-Type') ?? '';
    if (type.startsWith('multipart/form-data')) {
      const form = await c.req.parseBody({ all: false });
      try {
        meta = JSON.parse(String(form.meta ?? ''));
      } catch {
        return c.json({ error: 'Invalid request' }, 400);
      }
      const h = form.html;
      html = typeof h === 'string' ? h : h instanceof File ? await h.text() : null;
      const declared = Array.isArray(meta.assets) ? (meta.assets as Record<string, unknown>[]) : [];
      for (const a of declared.slice(0, 5000)) {
        const ref = str(a.ref, 32);
        const file = form[`asset:${ref}`];
        if (!/^[A-Za-z0-9_-]+$/.test(ref) || !(file instanceof File)) continue;
        assets.push({
          ref,
          url: str(a.url, 4096),
          mime: str(a.mime, 200).split(';')[0]!.trim().toLowerCase() || 'application/octet-stream',
          content: Buffer.from(await file.arrayBuffer()),
        });
      }
    } else {
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return c.json({ error: 'Invalid request' }, 400);
      meta = body;
      html = typeof body.html === 'string' ? body.html : null;
    }

    // Saved without tracking parameters or #fragment: the page, not how you got there.
    const url = cleanUrl(str(meta.url, 4096));
    if (!/^https?:\/\//i.test(url)) return c.json({ error: 'Only http and https pages can be clipped.' }, 400);

    // folderIds (from Extension 0.4.0), or the one folderId of older extensions.
    const folderIds = (Array.isArray(meta.folderIds) ? meta.folderIds.slice(0, 200) : [meta.folderId])
      .map(parseFolderId)
      .filter((id): id is number => id !== null);
    const newFolder = str(meta.newFolder, 120).trim();
    if (newFolder) folderIds.push(createFolder(newFolder).id);

    const missing: MissingAsset[] = (Array.isArray(meta.missing) ? (meta.missing as Record<string, unknown>[]) : [])
      .slice(0, 500)
      .map((m) => ({ url: str(m.url, 2048), reason: str(m.reason, 200) }));

    // A PDF tab (from Extension 0.4.x, if the server lists "pdf-clips"): the PDF is one of the
    // files, named by meta.pdf; there's no page. Its words are read here.
    let text = str(meta.text, 5_000_000);
    const pdfRef = str(meta.pdf, 32);
    const pdfFile = pdfRef ? assets.find((a) => a.ref === pdfRef) : undefined;
    let pdf: { text: string; pages: number } | null = null;
    if (pdfRef) {
      if (!pdfFile || !isPdf(pdfFile.content)) return c.json({ error: 'The PDF could not be read.' }, 400);
      pdfFile.mime = 'application/pdf';
      pdf = await pdfText(pdfFile.content);
      text = pdf.text;
      html = null;
    }

    const id = createClip({
      url,
      title: str(meta.title, 500),
      note: str(meta.note, 100_000),
      folderIds,
      siteName: str(meta.siteName, 200) || null,
      byline: str(meta.byline, 200) || null,
      excerpt: str(meta.excerpt, 1000) || null,
      text,
      html,
      assets,
      missing,
      icon: str(meta.icon, 64) || null,
      hero: str(meta.hero, 64) || null, // from Extension 0.3.10
      pdf: pdfFile ? pdfRef : null,
    });
    const pdfId = pdf && getItem(id)?.pdf_asset;
    if (pdfId) setPdfText(pdfId, pdf!.text, pdf!.pages);
    return c.json({ id, url: `${config.origin}/items/${id}` }, 201);
  },
);
