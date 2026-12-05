import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { api, ApiError, saveSettings } from '../utils/settings';
import type { CapturedPage, ClipRequest, ClipResult, FetchRequest, FetchResult } from '../utils/messages';

const MAX_ASSET_BYTES = 5 * 1024 * 1024;

export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const msg = message as FetchRequest | ClipRequest;
    if (msg?.type === 'fetch-asset') {
      fetchAsset(msg).then(sendResponse);
      return true; // async response
    }
    if (msg?.type === 'clip') {
      clip(msg).then(sendResponse);
      return true;
    }
    return undefined;
  });
});

// --- asset fetch for the capture script -------------------------------------------------------

async function fetchAsset({ url, as }: FetchRequest): Promise<FetchResult> {
  if (!/^https?:/i.test(url)) return { ok: false, error: 'unsupported scheme' };
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'force-cache' });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_ASSET_BYTES) return { ok: false, error: 'too large' };
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength > MAX_ASSET_BYTES) return { ok: false, error: 'too large' };
    if (as === 'text') return { ok: true, value: new TextDecoder().decode(buffer), bytes: buffer.byteLength };
    const type = (res.headers.get('content-type') ?? guessType(url)).split(';')[0]!.trim();
    return { ok: true, value: `data:${type};base64,${toBase64(new Uint8Array(buffer))}`, bytes: buffer.byteLength };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function guessType(url: string): string {
  const ext = new URL(url).pathname.split('.').pop()?.toLowerCase();
  const types: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
    ttf: 'font/ttf', otf: 'font/otf', css: 'text/css',
  };
  return types[ext ?? ''] ?? 'application/octet-stream';
}

// --- clipping ----------------------------------------------------------------------------------

async function badge(tabId: number, text: string, color: string) {
  await browser.action.setBadgeText({ tabId, text }).catch(() => {});
  await browser.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
}

async function clip(req: ClipRequest): Promise<ClipResult> {
  await badge(req.tabId, '…', '#6b6f76');
  try {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId: req.tabId },
      files: ['/content-scripts/capture.js'],
    });
    const page = injection?.result as CapturedPage | undefined;
    if (!page?.html) throw new Error("Couldn't read this page. Some pages (browser settings, extension stores) can't be clipped.");

    const saved = await api<{ id: number; url: string }>('/clips', {
      method: 'POST',
      body: {
        url: page.url,
        title: req.title.trim() || page.title,
        note: req.note,
        themeId: req.themeId || null,
        newTheme: req.newTheme,
        siteName: page.siteName,
        byline: page.byline,
        excerpt: page.excerpt,
        text: page.text,
        html: page.html,
      },
    });
    await saveSettings({ lastThemeId: req.newTheme ? String(await themeIdFor(req.newTheme)) : req.themeId });
    await badge(req.tabId, '✓', '#2f6f5e');
    setTimeout(() => badge(req.tabId, '', '#2f6f5e'), 4000);
    return { ok: true, itemUrl: saved.url, skipped: page.skipped };
  } catch (err) {
    await badge(req.tabId, '!', '#b3261e');
    const message = err instanceof ApiError || err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

/** After creating a theme from the popup, remember its id so it's preselected next time. */
async function themeIdFor(name: string): Promise<string> {
  const themes = await api<{ id: number; name: string }[]>('/themes').catch(() => []);
  return String(themes.find((t) => t.name.toLowerCase() === name.trim().toLowerCase())?.id ?? '');
}
