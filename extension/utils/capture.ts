import { Readability } from '@mozilla/readability';
import { browser } from 'wxt/browser';
import type { CapturedPage, FetchRequest, FetchResult, MissingAsset } from './messages';

// Builds a self-contained snapshot of the current page: scripts removed, stylesheets inlined,
// and every image, font and background replaced by a placeholder for a file the background
// worker has downloaded. The server stores those files and points the snapshot at them, so it
// renders the same after the original is gone.

const PARALLEL = 6;

/** Things the capture script itself knows it couldn't archive. */
type Budget = { missing: MissingAsset[] };

// --- asset fetching (through the background worker, which isn't bound by page CORS) ----------

const cache = new Map<string, Promise<string | null>>();

function fetchAsset(url: string, as: 'text' | 'asset', _budget: Budget): Promise<string | null> {
  const key = `${as}:${url}`;
  let p = cache.get(key);
  if (!p) {
    p = queue(async () => {
      // Failures are recorded by the background worker, which knows the reason.
      const res = (await browser.runtime.sendMessage({ type: 'fetch-asset', url, as } satisfies FetchRequest)) as
        | FetchResult
        | undefined;
      return res?.ok ? res.value : null;
    });
    cache.set(key, p);
  }
  return p;
}

// Simple concurrency limit so a page with hundreds of images doesn't flood the network.
let active = 0;
const waiting: (() => void)[] = [];
async function queue<T>(task: () => Promise<T>): Promise<T> {
  if (active >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await task();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

// --- helpers ---------------------------------------------------------------------------------

function absolute(url: string | null | undefined, base: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#')) return trimmed || null;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return null;
  }
}

const CSS_URL = /url\(\s*(['"]?)([^'")]+?)\1\s*\)/g;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?([^;]*);/g;

/** Inlines @import rules and url(...) references in a stylesheet. */
async function inlineCss(css: string, baseUrl: string, budget: Budget, depth = 0): Promise<string> {
  // @import: fetch and inline the imported sheet (wrapped in @media if it had a media query).
  if (depth < 4) {
    const imports = [...css.matchAll(CSS_IMPORT)];
    for (const m of imports) {
      const href = absolute(m[2], baseUrl);
      const media = (m[3] ?? '').trim();
      let replacement = '';
      if (href && !href.startsWith('data:')) {
        const text = await fetchAsset(href, 'text', budget);
        if (text) {
          const inner = await inlineCss(text, href, budget, depth + 1);
          replacement = media && !/^layer|^supports/i.test(media) ? `@media ${media} {\n${inner}\n}` : inner;
        }
      }
      css = css.replace(m[0], replacement);
    }
  }

  const refs = new Set<string>();
  for (const m of css.matchAll(CSS_URL)) {
    const href = absolute(m[2], baseUrl);
    if (href && /^https?:/i.test(href)) refs.add(href);
  }
  const archived = new Map<string, string>();
  await Promise.all(
    [...refs].map(async (href) => {
      const ref = await fetchAsset(href, 'asset', budget);
      if (ref) archived.set(href, ref);
    }),
  );
  return css.replace(CSS_URL, (whole, _q, raw: string) => {
    const href = absolute(raw, baseUrl);
    if (!href || !/^https?:/i.test(href)) return whole;
    // Not archived: leave the original URL (the viewer won't load it; it's listed as missing).
    return `url("${archived.get(href) ?? href}")`;
  });
}

function cssFromRules(sheet: CSSStyleSheet): string | null {
  try {
    return Array.from(sheet.cssRules, (r) => r.cssText).join('\n');
  } catch {
    return null; // cross-origin sheet: rules not readable
  }
}

// --- the snapshot ----------------------------------------------------------------------------

// Lazy-loading scripts (lazysizes and look-alikes) keep an image's real address in data-src
// until it scrolls into view, and sites hide it until the script marks it "lazyloaded". The
// snapshot has no scripts, so take the real address and mark it loaded the way lazysizes would.
const LAZY_SRC_ATTRS = ['data-src', 'data-lazy-src', 'data-original'];
const LAZY_CLASS = /(^|\s)(lazyload|lazyloading)(\s|$)/;

function markLoaded(img: Element) {
  const classes = (img.getAttribute('class') ?? '').split(/\s+/).filter((c) => c && c !== 'lazyload' && c !== 'lazyloading');
  img.setAttribute('class', [...classes, 'lazyloaded'].join(' '));
}

async function snapshot(budget: Budget): Promise<string> {
  const base = document.baseURI;
  const originals = Array.from(document.documentElement.querySelectorAll('*'));
  // Copy into a detached document: there, images don't load and the page's inline handlers
  // never run. (A copy inside the live page would try to load the temporary snaffle-asset:
  // addresses, and handlers like onerror="this.src='spinner.png'" would overwrite them.)
  const inert = document.implementation.createHTMLDocument('');
  const root = inert.importNode(document.documentElement, true) as HTMLElement;
  const copies = Array.from(root.querySelectorAll('*'));
  const tasks: Promise<void>[] = [];

  // Pass 1: things only the live page knows (current image, form values, canvas pixels,
  // stylesheet contents), paired up by position with the clone.
  originals.forEach((orig, i) => {
    const copy = copies[i];
    if (!copy) return;

    if (orig instanceof HTMLImageElement) {
      const lazy = LAZY_SRC_ATTRS.map((name) => orig.getAttribute(name)).find((v) => v && v.trim());
      const shown = orig.currentSrc || orig.src;
      // Not loaded yet: what's shown is a placeholder (a spinner image or a data: blank), so
      // take the real address the lazy-loading script was waiting to use.
      const pending = !!lazy && (!shown || shown.startsWith('data:') || LAZY_CLASS.test(orig.getAttribute('class') ?? ''));
      const src = pending ? absolute(lazy, base) : shown || absolute(lazy ?? null, base);
      copy.removeAttribute('srcset');
      copy.removeAttribute('sizes');
      copy.removeAttribute('loading');
      if (LAZY_CLASS.test(copy.getAttribute('class') ?? '')) markLoaded(copy);
      if (src) {
        copy.setAttribute('src', src);
        if (/^https?:/i.test(src)) {
          tasks.push(
            fetchAsset(src, 'asset', budget).then((ref) => {
              if (ref) copy.setAttribute('src', ref);
            }),
          );
        }
      }
    } else if (orig instanceof HTMLVideoElement || orig instanceof HTMLAudioElement) {
      // Posters are archived; the media itself isn't yet (it can be very large).
      if (orig instanceof HTMLVideoElement && orig.poster) {
        const poster = orig.poster;
        tasks.push(
          fetchAsset(poster, 'asset', budget).then((ref) => {
            if (ref) copy.setAttribute('poster', ref);
          }),
        );
      }
      const media = orig.currentSrc || orig.src;
      if (media && /^https?:/i.test(media)) budget.missing.push({ url: media, reason: 'video and audio are not archived yet' });
      copy.removeAttribute('src');
      copy.querySelectorAll('source').forEach((s) => s.remove());
    } else if (orig instanceof HTMLCanvasElement) {
      try {
        const img = inert.createElement('img');
        img.src = orig.toDataURL();
        img.width = orig.width;
        img.height = orig.height;
        img.setAttribute('style', orig.getAttribute('style') ?? '');
        copy.replaceWith(img);
      } catch {
        /* tainted canvas: leave blank */
      }
    } else if (orig instanceof HTMLInputElement) {
      if (orig.type === 'checkbox' || orig.type === 'radio') {
        if (orig.checked) copy.setAttribute('checked', '');
        else copy.removeAttribute('checked');
      } else if (orig.type !== 'password') {
        copy.setAttribute('value', orig.value);
      }
    } else if (orig instanceof HTMLTextAreaElement) {
      copy.textContent = orig.value;
    } else if (orig instanceof HTMLSelectElement) {
      Array.from(copy.querySelectorAll('option')).forEach((opt, j) => {
        if (orig.options[j]?.selected) opt.setAttribute('selected', '');
        else opt.removeAttribute('selected');
      });
    } else if (orig instanceof HTMLLinkElement && /\bstylesheet\b/i.test(orig.rel) && orig.href) {
      const href = orig.href;
      const media = orig.media;
      const sheet = orig.sheet as CSSStyleSheet | null;
      tasks.push(
        (async () => {
          const css = (await fetchAsset(href, 'text', budget)) ?? (sheet ? cssFromRules(sheet) : null);
          const style = inert.createElement('style');
          if (media && media !== 'all') style.setAttribute('media', media);
          style.textContent = css ? await inlineCss(css, href, budget) : '';
          copy.replaceWith(style);
        })(),
      );
    } else if (orig instanceof HTMLStyleElement) {
      const text = orig.textContent ?? '';
      // CSS-in-JS libraries insert rules with insertRule, leaving the element empty.
      const css = text.trim() ? text : orig.sheet ? cssFromRules(orig.sheet as CSSStyleSheet) ?? '' : '';
      tasks.push(
        inlineCss(css, base, budget).then((inlined) => {
          copy.textContent = inlined;
        }),
      );
    }

    const style = copy.getAttribute('style');
    if (style && style.includes('url(')) {
      tasks.push(inlineCss(style, base, budget).then((s) => copy.setAttribute('style', s)));
    }
  });

  await Promise.all(tasks);

  // Pass 2: strip anything active, and make remaining links absolute.
  root
    .querySelectorAll(
      'script, noscript, iframe, frame, frameset, object, embed, applet, base, template, ' +
        'link:not([rel~="stylesheet"]), meta[http-equiv], meta[charset]',
    )
    .forEach((el) => {
      // Keep icons for the page title, everything else goes.
      if (el instanceof HTMLLinkElement && /\bicon\b/i.test(el.getAttribute('rel') ?? '')) {
        const href = absolute(el.getAttribute('href'), base);
        if (href) return el.setAttribute('href', href);
      }
      el.remove();
    });
  root.querySelectorAll('picture source').forEach((el) => el.remove());
  // Embedded frames are removed; note what they were.
  document.querySelectorAll('iframe[src], embed[src], object[data]').forEach((el) => {
    const url = el.getAttribute('src') ?? el.getAttribute('data') ?? '';
    const abs = absolute(url, base);
    if (abs && /^https?:/i.test(abs)) budget.missing.push({ url: abs, reason: 'embedded frame (e.g. video, map) not archived' });
  });

  // Other browser extensions put their own images and links into pages. Those addresses only
  // work inside that browser, so they'd be broken in the saved copy: drop them.
  const EXTENSION_URL = /^\s*(chrome|moz|safari-web|ms-browser)-extension:/i;
  for (const el of Array.from(root.querySelectorAll('img, video, audio, source, link'))) {
    if (['src', 'href', 'poster'].some((name) => EXTENSION_URL.test(el.getAttribute(name) ?? ''))) el.remove();
  }

  for (const el of Array.from(root.querySelectorAll('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(attr.name);
      else if ((name === 'href' || name === 'src' || name === 'action' || name === 'poster') && attr.value) {
        if (/^\s*javascript:/i.test(attr.value) || EXTENSION_URL.test(attr.value)) el.removeAttribute(attr.name);
        else if (!attr.value.startsWith('data:') && !attr.value.startsWith('#')) {
          const abs = absolute(attr.value, base);
          if (abs) el.setAttribute(attr.name, abs);
        }
      } else if (name === 'srcset') {
        el.removeAttribute(attr.name);
      }
    }
  }

  // Constructed stylesheets (used by some frameworks) aren't in the DOM at all.
  const adopted = document.adoptedStyleSheets ?? [];
  const head = root.querySelector('head') ?? root.insertBefore(inert.createElement('head'), root.firstChild);
  for (const sheet of adopted) {
    const css = cssFromRules(sheet);
    if (!css) continue;
    const style = inert.createElement('style');
    style.textContent = await inlineCss(css, base, budget);
    head.appendChild(style);
  }

  const charset = inert.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  head.prepend(charset);
  const source = inert.createElement('meta');
  source.setAttribute('name', 'snaffle-source');
  source.setAttribute('content', location.href);
  head.appendChild(source);

  return `<!DOCTYPE html>\n${root.outerHTML}`;
}

// --- readable text ---------------------------------------------------------------------------

function readable() {
  try {
    const article = new Readability(document.cloneNode(true) as Document, { charThreshold: 200 }).parse();
    if (article?.textContent && article.textContent.trim().length > 200) return article;
  } catch {
    /* fall through */
  }
  return null;
}

function collapse(text: string) {
  return text.replace(/[ \t\f\v ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function capturePage(): Promise<CapturedPage> {
  const budget: Budget = { missing: [] };
  const article = readable();
  const html = await snapshot(budget);
  const meta = (name: string) =>
    document.querySelector<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"]`)?.content?.trim() || null;

  return {
    url: location.href,
    title: (article?.title || document.title || location.href).trim(),
    siteName: article?.siteName || meta('og:site_name'),
    byline: article?.byline || meta('author'),
    excerpt: article?.excerpt || meta('description') || meta('og:description'),
    // Readability's text when it found an article; otherwise everything visible on the page.
    text: collapse(article?.textContent || document.body?.innerText || ''),
    html,
    missing: budget.missing,
  };
}
