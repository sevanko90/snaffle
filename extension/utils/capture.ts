import { Readability } from '@mozilla/readability';
import { browser } from 'wxt/browser';
import type { CapturedPage, FetchRequest, FetchResult, MissingAsset, StoreCssRequest } from './messages';

// Builds a self-contained snapshot of the current page: scripts removed, stylesheets inlined,
// and every image, font and background replaced by a placeholder for a file the background
// worker has downloaded. The server stores those files and points the snapshot at them, so it
// renders the same after the original is gone.

const PARALLEL = 6;

/** Things the capture script itself knows it couldn't archive. */
type Budget = {
  missing: MissingAsset[];
  /** Images the page's CSS is showing right now (backgrounds, icons, masks): see shownCssImages. */
  shown?: Set<string>;
  /** Files the page has loaded (fonts among them), and whether that list may be cut short. */
  loaded?: { urls: Set<string>; full: boolean };
  /** The page's font faces that have loaded (see loadedFaces). */
  faces?: Set<string>;
};

/** The browser's list of files the page loaded. It stops at 250 entries unless the site asks for
 * more, so at 250 or over, a font missing from it may still be in use. */
function loadedFiles(): Budget['loaded'] {
  const entries = performance.getEntriesByType('resource');
  if (!entries.length) return undefined; // no list (unusual): keep every font, as before
  return { urls: new Set(entries.map((e) => e.name)), full: entries.length >= 250 };
}

/** A font face as family, weight, style and alphabet (unicode-range), in one comparable string. */
function faceKey(family: string, weight: string, style: string, range: string): string {
  const w = weight.trim().toLowerCase().replace(/^normal$/, '400').replace(/^bold$/, '700');
  // As numbers: stylesheets write "U+0000-00FF", the browser "U+0-FF".
  const r =
    range
      .toLowerCase()
      .split(',')
      .map((t) => t.trim().replace(/[0-9a-f]+/g, (hex) => parseInt(hex, 16).toString(16)))
      .filter(Boolean)
      .join(',') || 'u+0-10ffff';
  return [family.trim().replace(/^['"]|['"]$/g, '').toLowerCase(), w || '400', style.trim().toLowerCase() || 'normal', r].join('|');
}

/** The page's font faces that have loaded. The list of files the page loaded can miss fonts (some
 * sites clear it, and fonts loaded early may not be in it), but the browser knows which faces it
 * is using. */
function loadedFaces(): Set<string> {
  const faces = new Set<string>();
  try {
    document.fonts.forEach((f) => {
      if (f.status === 'loaded') faces.add(faceKey(f.family, f.weight, f.style, f.unicodeRange));
    });
  } catch {
    /* no font list: rely on the list of files */
  }
  return faces;
}

/** The key of a @font-face rule's descriptors (see faceKey). */
function ruleFaceKey(face: string): string {
  const get = (name: string) => face.match(new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]+)`, 'i'))?.[1] ?? '';
  return faceKey(get('font-family'), get('font-weight'), get('font-style'), get('unicode-range'));
}

/** Which of a @font-face's files to keep: the ones the page loaded (sites list several formats
 * and alphabets; the browser fetches only what it needs). None in the list of files: if the page
 * is using the face, or the list was cut short, the first format a current browser would use;
 * otherwise the font isn't in use. */
function fontFilesToKeep(urls: string[], face: string, budget: Budget): string[] {
  const { loaded, faces } = budget;
  if (!loaded && !faces?.size) return urls;
  const used = loaded ? urls.filter((url) => loaded.urls.has(url)) : [];
  if (used.length) return used;
  if (!loaded?.full && !faces?.has(ruleFaceKey(face))) return [];
  const first = urls.find((url) => !/\.(eot|svg)([?#]|$)/i.test(url));
  return first ? [first] : [];
}

// --- asset fetching (through the background worker, which isn't bound by page CORS) ----------

const cache = new Map<string, Promise<string | null>>();

/** For each image address: the largest size (longest side, pixels) any use of it needs. 0: as it is. */
const imageFit = new Map<string, number>();

function fetchAsset(url: string, as: 'text' | 'asset', _budget: Budget, data?: string): Promise<string | null> {
  const key = `${as}:${url}`;
  let p = cache.get(key);
  if (!p) {
    p = queue(async () => {
      const fit = as === 'asset' ? imageFit.get(url) || undefined : undefined;
      const matte = as === 'asset' ? imageMatte.get(url) || undefined : undefined;
      // Failures are recorded by the background worker, which knows the reason.
      const res = (await browser.runtime.sendMessage({ type: 'fetch-asset', url, data, as, fit, matte } satisfies FetchRequest)) as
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

/** Keeps a stylesheet as an archived file; returns its placeholder, or null if it couldn't. */
async function storeCss(css: string): Promise<string | null> {
  const res = (await browser.runtime.sendMessage({ type: 'store-css', css } satisfies StoreCssRequest)) as FetchResult | undefined;
  return res?.ok ? res.value : null;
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
const FONT_FACE = /@font-face\s*\{[^}]*\}/g;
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

  // Fonts only if the page loaded them (see fontFilesToKeep); other images only if the page is
  // showing them: stylesheets often name a whole icon library, of which a page uses a few.
  const fonts = new Set<string>();
  const keptFonts = new Set<string>();
  for (const face of css.match(FONT_FACE) ?? []) {
    const urls = [...face.matchAll(CSS_URL)].map((m) => absolute(m[2], baseUrl)).filter((u): u is string => !!u && /^https?:/i.test(u));
    urls.forEach((u) => fonts.add(u));
    fontFilesToKeep(urls, face, budget).forEach((u) => keptFonts.add(u));
  }
  const refs = new Set<string>();
  for (const m of css.matchAll(CSS_URL)) {
    const href = absolute(m[2], baseUrl);
    if (!href || !/^https?:/i.test(href)) continue;
    if (fonts.has(href) ? keptFonts.has(href) : !budget.shown || budget.shown.has(href)) refs.add(href);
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

/** Images the page's CSS is showing on any element now (including web components and
 * ::before/::after). The browser reports them as absolute addresses. */
function shownCssImages(): Set<string> {
  const shown = new Set<string>();
  const props = ['background-image', 'mask-image', '-webkit-mask-image', 'list-style-image', 'border-image-source', 'content'];
  const visit = (root: Document | ShadowRoot) => {
    for (const el of Array.from(root.querySelectorAll('*'))) {
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(el, pseudo);
        for (const prop of props) {
          const value = style.getPropertyValue(prop);
          if (!value.includes('url(')) continue;
          for (const m of value.matchAll(CSS_URL)) {
            const href = absolute(m[2], document.baseURI);
            if (href) shown.add(href);
          }
        }
      }
      const shadow = shadowRootOf(el);
      if (shadow) visit(shadow);
    }
  };
  visit(document);
  return shown;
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

// Web components keep their structure in a shadow root, outside the page's own markup. Each one
// is saved as a <template shadowrootmode>, which browsers turn back into a shadow root when the
// saved page loads. Only what's on the page now is saved: Snaffle never scrolls, so an endless
// feed is saved as far as it had loaded. Components more than a few screens away aren't.
//
// Components share stylesheets set from script (often hundreds of KB each, used by hundreds of
// components). Each one is archived once as a file the components link to: copying it into every
// component made a scrolled news feed 30 MB of repeated CSS.
const MAX_SHADOW_ROOTS = 1000;
/** Stylesheets over this many characters are kept as files (see styleFile); smaller stay in the page. */
const STYLE_FILE_MIN = 2048;
/** Another extension's own files: only extensions have these addresses, so they're removed. */
const EXTENSION_URL = /^\s*(chrome|moz|safari-web|ms-browser)-extension:/i;
const MAX_SHADOW_DEPTH = 20;
const NEAR_SCREENS = 3;

/** How far an element is from what's on screen, in pixels (0: on screen). Hidden: very far. */
function distanceFromScreen(el: Element): number {
  const rect = el.getBoundingClientRect();
  if (!rect.width && !rect.height) return 1e9;
  if (rect.bottom < 0) return -rect.bottom;
  if (rect.top > innerHeight) return rect.top - innerHeight;
  return 0;
}
const SHADOW_MARK = 'data-snaffle-shadow';

// --- image sizes -------------------------------------------------------------------------------
// Sites often send a photo far bigger than the space it fills (a 2000 px photo in a 400 px box).
// Each image is kept at the size it's shown at, twice over for sharp screens and print. Images
// the saved copy can't show at all (other carousel slides, hidden tabs and menus) get a small
// copy: there for completeness, not worth megabytes.

const SHARP = 2;
const HIDDEN_FIT = 480;
const MIN_FIT = 320;

/** An image kept invisible only until it loads (lazy-loading scripts fade images in): its own
 * opacity 0 doesn't mean hidden. The saved copy shows it (see markLoaded). */
function fadesIn(img: Element): boolean {
  if (!(img instanceof HTMLImageElement)) return false;
  return LAZY_CLASS.test(img.getAttribute('class') ?? '') || !img.complete || !img.naturalWidth;
}

/** Hidden in the page or cut off by a box around it, unless it's in a carousel's shown slide. */
function outOfView(img: Element, rect: DOMRect): boolean {
  if (!rect.width || !rect.height) return true;
  // Laid out but invisible: a closed lightbox or pop-up (visibility is inherited; opacity isn't).
  if (getComputedStyle(img).visibility === 'hidden') return true;
  for (let el: Element | null = fadesIn(img) ? img.parentElement : img; el && el !== document.body; el = el.parentElement) {
    if (getComputedStyle(el).opacity === '0') return true;
  }
  for (let el = img.parentElement; el && el !== document.body; el = el.parentElement) {
    if (shownSlides.has(el)) return false;
    const style = getComputedStyle(el);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const box = el.getBoundingClientRect();
    if (rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom) return true;
  }
  return false;
}

/**
 * Never seen in the saved copy: hidden (closed menus, pop-ups, lightboxes, a carousel's other
 * slides) or cut off by a box that can't be scrolled. The saved copy runs no scripts, so nothing
 * can reveal these: they get a placeholder instead of a file. Images cut off by a box that
 * scrolls (a row of products) are kept: you can scroll it in the saved copy.
 */
function neverShown(img: Element): boolean {
  const rect = img.getBoundingClientRect();
  if (!rect.width || !rect.height) return true;
  if (getComputedStyle(img).visibility === 'hidden') return true;
  for (let el: Element | null = fadesIn(img) ? img.parentElement : img; el && el !== document.body; el = el.parentElement) {
    if (getComputedStyle(el).opacity === '0') return true;
  }
  for (let el = img.parentElement; el && el !== document.body; el = el.parentElement) {
    if (shownSlides.has(el)) return false;
    const style = getComputedStyle(el);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const box = el.getBoundingClientRect();
    const outside = rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom;
    if (!outside) continue;
    const scrolls = (v: string) => v === 'auto' || v === 'scroll';
    return !(scrolls(style.overflowX) || scrolls(style.overflowY));
  }
  return false;
}

/** What a never-shown image becomes: an empty picture of the same size (so the page lays out
 * exactly as before), written into the page rather than kept as a file. */
function placeholder(img: HTMLImageElement): string {
  const rect = img.getBoundingClientRect();
  const w = img.naturalWidth || Math.round(rect.width) || Number(img.getAttribute('width')) || 1;
  const h = img.naturalHeight || Math.round(rect.height) || Number(img.getAttribute('height')) || 1;
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'/%3E`;
}

/** The longest side (pixels) an image needs, or 0 to keep it as it is (not much bigger than needed). */
function neededFit(img: HTMLImageElement): number {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const rect = img.getBoundingClientRect();
  if (!w || !h) {
    // Not loaded yet (lazy, further down, a hidden slide or pop-up): its own size is unknown, so
    // go by its box on the page; none, or out of view: the hidden size. The background worker
    // leaves it alone if it turns out smaller than this.
    if (outOfView(img, rect)) return HIDDEN_FIT;
    return Math.max(MIN_FIT, Math.ceil(Math.max(rect.width, rect.height) * SHARP));
  }
  const longest = Math.max(w, h);
  let fit = HIDDEN_FIT;
  if (!outOfView(img, rect)) {
    // Enough to cover the box both ways (object-fit: cover crops the rest).
    const scale = Math.max((rect.width * SHARP) / w, (rect.height * SHARP) / h);
    fit = Math.max(MIN_FIT, Math.ceil(longest * scale));
  }
  return fit < longest * 0.8 ? fit : 0;
}

// --- the main picture ---------------------------------------------------------------------------
// For the library: the product photo or lead image. Large, near the top, in the page's content;
// a carousel's shown slide and the page's own og:image count for more. Logos, banners, icons and
// anything in the site's header, navigation or footer don't count.

/** Images the snapshot archives, with the address each is archived under. */
const heroCandidates: { img: HTMLImageElement | HTMLCanvasElement; src: string }[] = [];
/** An image's or canvas's own size (pixels), and its description. */
const pixels = (el: HTMLImageElement | HTMLCanvasElement) =>
  el instanceof HTMLImageElement ? { w: el.naturalWidth, h: el.naturalHeight, alt: el.alt } : { w: el.width, h: el.height, alt: el.getAttribute('aria-label') ?? '' };

function stem(url: string): string {
  try {
    return (new URL(url, location.href).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '').toLowerCase();
  } catch {
    return '';
  }
}

function pickHero(): string | null {
  const og = document.querySelector<HTMLMetaElement>('meta[property="og:image"], meta[name="og:image"]')?.content;
  const ogStem = og ? stem(og) : '';
  let best: string | null = null;
  let bestScore = 0;
  for (const { img, src } of heroCandidates) {
    const { w, h, alt } = pixels(img);
    if (/\.svg(\?|#|$)/i.test(src) || w < 200 || h < 150) continue;
    const ratio = w / h;
    if (ratio > 2.6 || ratio < 0.4) continue; // banners and strips
    // Names that say what the image is for. Not the description (alt), which describes what it
    // shows: a product range can be called "Icons" (LEGO); there only "logo" counts.
    const hint = `${img.className} ${img.id} ${src}`.toLowerCase();
    if (/logo|banner|promo|sprite|icon|avatar|badge|advert/.test(hint) || /\blogo\b/i.test(alt)) continue;
    // The site's own header, navigation and footer; but an article's header (with its heading
    // and lead photo, as news sites do) counts.
    const chrome = img.closest('header, nav, footer, aside, [role=banner], [role=navigation], [role=contentinfo]');
    const articleHeader = chrome?.tagName === 'HEADER' && (!!chrome.closest('main, article, [role=main]') || !!chrome.querySelector('h1'));
    if (chrome && !articleHeader) continue;
    const rect = img.getBoundingClientRect();
    if (outOfView(img, rect) || rect.width < 120 || rect.height < 90) continue;
    const top = rect.top + scrollY;
    if (top > innerHeight * 2.5) continue; // well down the page
    let score = Math.min(rect.width * rect.height, 700 * 700);
    if (top > innerHeight) score *= 0.6;
    if (img.closest('main, article, [role=main]')) score *= 1.3;
    let el: Element | null = img;
    while (el && !shownSlides.has(el)) el = el.parentElement;
    if (el) score *= 2;
    const s = stem(src);
    if (ogStem && s && (s === ogStem || s.includes(ogStem) || ogStem.includes(s))) score *= 3;
    if (score > bestScore) [best, bestScore] = [src, score];
  }
  return best;
}

/** For each image address: the plain colour behind it wherever it's used, or null if that's not
 * one plain colour (a picture or gradient behind it, or different colours in different places). */
const imageMatte = new Map<string, string | null>();

/** The plain, opaque colour behind an image on the page, or null if it isn't one. */
function plainBackdrop(img: Element): string | null {
  for (let el: Element | null = img; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.backgroundImage !== 'none') return null;
    const colour = style.backgroundColor.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
    if (!colour) return null;
    const alpha = colour[4] === undefined ? 1 : Number(colour[4]);
    if (alpha === 1) return `rgb(${colour[1]}, ${colour[2]}, ${colour[3]})`;
    if (alpha > 0) return null; // see-through colour: what shows depends on what's under it
  }
  // Nothing painted: the browser's own page colour.
  return /dark/.test(getComputedStyle(document.documentElement).colorScheme) ? null : 'rgb(255, 255, 255)';
}

function noteMatte(url: string, matte: string | null) {
  if (!imageMatte.has(url)) imageMatte.set(url, matte);
  else if (imageMatte.get(url) !== matte) imageMatte.set(url, null);
}

/** Notes how big an image needs to be; an address used several times gets the largest. */
function noteFit(url: string, fit: number) {
  const known = imageFit.get(url);
  if (known === undefined) imageFit.set(url, fit);
  else if (known !== 0) imageFit.set(url, fit === 0 ? 0 : Math.max(known, fit));
}

type ChromeDom = { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } };

/** An element's shadow root, closed ones included where the browser lets extensions see them. */
function shadowRootOf(el: Element): ShadowRoot | null {
  // Only HTML elements can have shadow roots (Chrome's call throws for SVG and MathML ones).
  if (!(el instanceof HTMLElement)) return null;
  const chromeDom = (globalThis as { chrome?: ChromeDom }).chrome?.dom;
  if (chromeDom?.openOrClosedShadowRoot) {
    try {
      return chromeDom.openOrClosedShadowRoot(el);
    } catch {
      return el.shadowRoot;
    }
  }
  const firefox = (el as Element & { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot;
  return firefox ?? el.shadowRoot;
}

/** Where you were: the content block (a post, a comment, a section) at the top of the screen,
 * so the saved page can jump there. The outermost block that's reasonably wide and starts near
 * the screen, not the smallest element there: small ones (buttons, icons) may only appear once
 * the site's scripts run, so they can be missing or empty in the saved copy. Not fixed headers.
 * Only once scrolled down; null at the top. */
const SCROLL_MARK = 'snaffle-scrolled-here';
function scrolledTo(): Element | null {
  if (scrollY < innerHeight / 2) return null;
  const stuck = (el: Element) => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      if (/fixed|sticky/.test(getComputedStyle(e).position)) return true;
    }
    return false;
  };
  for (const y of [0.25, 0.4, 0.6].map((f) => innerHeight * f)) {
    const hit = document.elementsFromPoint(innerWidth / 2, y).find((e) => e !== document.body && e !== document.documentElement && !stuck(e));
    let best: Element | null = null;
    for (let e: Element | null = hit ?? null; e && e !== document.body; e = e.parentElement) {
      const rect = e.getBoundingClientRect();
      if (rect.top < -innerHeight / 2) break;
      if (rect.width >= innerWidth * 0.3 && rect.height >= 24) best = e;
    }
    if (best) return best;
  }
  return null;
}

// A box's scroll position isn't part of the page's markup: the saved copy opens every box
// scrolled to the start. Photo carousels often slide by scrolling a box (and loop carousels put a
// copy of the last photo first, so the copy showed the last photo). Without scripts, the saved
// copy can't scroll, so the box's contents are moved instead (CSS `translate`, which leaves any
// transform the site set alone).

/** The slide each moved carousel shows in the saved copy (its images are kept at full size). */
const shownSlides = new WeakSet<Element>();

/** What tells two slides apart: their images and text. Empty: can't tell. */
function slideKey(el: Element): string {
  const images = Array.from(el.querySelectorAll('img'), (img) => img.getAttribute('src') ?? LAZY_SRC_ATTRS.map((a) => img.getAttribute(a)).find(Boolean) ?? '');
  return images.join(' ') + (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** How many copies a loop carousel put before its first slide. Either copies of its last few (the
 * same number of copies of its first ones come at the end), or the whole set over and over, the
 * middle one being the real one. 0: none. A slide that can't be told apart (a video, or its copy
 * left empty) neither proves nor disproves a loop, but each run of copies needs at least one
 * slide that matches the one it copies. */
function loopCopies(slides: Element[]): number {
  const keys = slides.map(slideKey);
  const n = keys.length;
  /** Whether the k slides from `a` are the same as the k from `b`, as far as can be told. */
  const same = (a: number, b: number, k: number) => {
    let matches = 0;
    for (let i = 0; i < k; i++) {
      const [x, y] = [keys[a + i], keys[b + i]];
      if (!x || !y) continue;
      if (x !== y) return false;
      matches++;
    }
    return matches > 0;
  };
  // Whole sets first: half a set from each end matches too, which would start mid-set.
  for (let size = 2; size <= n / 3; size++) {
    if (n % size) continue;
    const sets = n / size;
    let match = true;
    for (let set = 1; set < sets && match; set++) match = same(0, set * size, size);
    if (match) return Math.floor(sets / 2) * size;
  }
  for (let k = 1; k <= n / 3; k++) {
    if (same(0, n - 2 * k, k) && same(n - k, k, k)) return k;
  }
  return 0;
}

/** How far to move a scrolled box's contents in the saved copy (null: leave it). A carousel (it
 * snaps sideways to its slides, or loops) shows its first slide: on a shop page the first photo
 * is the one that matters, even if you had swiped along. Other boxes you can't scroll (the
 * site's script did) stay where they were. Boxes you can scroll open at the start, as before, so
 * nothing in them is out of reach. */
function scrollShift(el: Element): { x: number; y: number } | null {
  if (!el.scrollLeft && !el.scrollTop) return null;
  if (el === document.documentElement || el === document.body) return null; // the page: see scrolledTo
  const style = getComputedStyle(el);
  if (style.direction === 'rtl') return null; // scrolls the other way: left as before
  const fixed = (overflow: string) => overflow === 'hidden' || overflow === 'clip';
  if (el.scrollLeft && el.scrollWidth > el.clientWidth) {
    let slides = Array.from(el.children).filter((c) => !(c instanceof HTMLTemplateElement));
    if (slides.length === 1) slides = Array.from(slides[0]!.children); // slides inside a track
    const copies = slides.length > 2 ? loopCopies(slides) : 0;
    if (copies || /\b(x|both|inline)\b/.test(style.scrollSnapType)) {
      const first = slides[copies];
      if (!first) return null;
      shownSlides.add(first);
      const x = first.getBoundingClientRect().left - el.getBoundingClientRect().left - el.clientLeft + el.scrollLeft - (parseFloat(style.scrollPaddingLeft) || 0);
      return x ? { x, y: 0 } : null;
    }
  }
  const x = fixed(style.overflowX) ? el.scrollLeft : 0;
  const y = fixed(style.overflowY) ? el.scrollTop : 0;
  return x || y ? { x, y } : null;
}

/** "Where you were" for the saved page: a small pill at the top linking to the scroll mark. It's
 * in its own shadow root so the site's CSS can't restyle it, and fades out as you scroll (in
 * browsers with scroll-driven animations; elsewhere it stays). */
function jumpLink(target: string): HTMLElement {
  const doc = document.implementation.createHTMLDocument('');
  const host = doc.createElement('div');
  host.setAttribute('id', 'snaffle-jump');
  host.innerHTML = `<template shadowrootmode="open" ${SHADOW_MARK}><style>
    a { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
      padding: 7px 14px; border-radius: 999px; background: #c99bc9; color: #241726; border: 1px solid rgb(0 0 0 / 0.25); text-decoration: none;
      font: 500 13px/1.2 system-ui, -apple-system, sans-serif; box-shadow: 0 2px 10px rgb(0 0 0 / 0.3); }
    a:hover { background: #dbb6db; }
    @supports (animation-timeline: scroll()) {
      a { animation: fade linear both; animation-timeline: scroll(root); animation-range: 0 240px; }
      @keyframes fade { to { opacity: 0; visibility: hidden; } }
    }
  </style><a target="_self">↓ Where you were when you clipped this</a></template>`;
  host.querySelector('template')!.content.querySelector('a')!.setAttribute('href', `#${encodeURIComponent(target)}`);
  return host;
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
  const here = scrolledTo();
  const marked = here ? copies[originals.indexOf(here)] : undefined;
  // A block with an id keeps it (the site's CSS may use it); the link goes there instead.
  if (marked && !marked.id) marked.setAttribute('id', SCROLL_MARK);
  const tasks: Promise<void>[] = [];
  /** Images, archived after everything else in order of distance from the screen: if the clip
   * runs out of room, it's the far-away ones that are left out. */
  const imageJobs: { distance: number; run: () => Promise<void> }[] = [];
  /** Canvases kept as pictures so far (each gets its own label). */
  let canvases = 0;
  /** Image addresses shown somewhere on the page (archived even where another use is hidden). */
  const shownImages = new Set<string>();
  /** The saved shadow roots' contents: pass 2 cleans each one like the page itself. */
  const shadows: DocumentFragment[] = [];
  /** Each shared stylesheet, archived once: its placeholder, or its text if that failed. */
  const sheetFiles = new Map<CSSStyleSheet, Promise<{ ref: string | null; css: string }>>();
  /** The same, for stylesheets and <style> elements (keyed by their address and text). */
  const styleFiles = new Map<string, Promise<{ ref: string | null; css: string }>>();
  /**
   * A large stylesheet is kept as a file, not copied into the page: the server stores each
   * distinct file once, so the same stylesheet in many clips (every page of one shop, a CMS's
   * copy of Bootstrap) takes the space of one. Its text is unchanged (only its files' addresses
   * are, as when it was in the page). Small ones aren't worth a file: null, keep it in the page.
   */
  const styleFile = (css: string, baseUrl: string) => {
    const key = `${baseUrl}\n${css}`;
    let file = styleFiles.get(key);
    if (!file) {
      file = inlineCss(css, baseUrl, budget).then(async (inlined) => ({
        ref: inlined.length > STYLE_FILE_MIN ? await storeCss(inlined) : null,
        css: inlined,
      }));
      styleFiles.set(key, file);
    }
    return file;
  };
  /** Puts a stylesheet where `copy` is: a link to its file, or a <style> with its text. */
  const placeStyle = (copy: Element, { ref, css }: { ref: string | null; css: string }, media: string) => {
    const el = inert.createElement(ref ? 'link' : 'style');
    if (ref) {
      el.setAttribute('rel', 'stylesheet');
      el.setAttribute('href', ref);
    } else el.textContent = css;
    if (media && media !== 'all') el.setAttribute('media', media);
    copy.replaceWith(el);
  };

  // Pass 1: things only the live page knows (current image, form values, canvas pixels,
  // stylesheet contents, shadow roots), paired up by position with the clone.
  const copyLive = (originals: Element[], copies: Element[], depth: number) => originals.forEach((orig, i) => {
    const copy = copies[i];
    if (!copy) return;
    copyShadow(orig, copy, depth);
    const shift = scrollShift(orig);
    if (shift) {
      for (const child of Array.from(copy.children)) {
        if (child.hasAttribute(SHADOW_MARK)) continue;
        const style = child.getAttribute('style');
        child.setAttribute('style', `${style ? `${style.replace(/;?\s*$/, ';')} ` : ''}translate: ${-shift.x}px ${-shift.y}px;`);
      }
    }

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
          // A pending lazy image goes by its box too (neededFit), like any image not loaded yet.
          const hidden = neverShown(orig);
          const stand = hidden ? placeholder(orig) : '';
          if (!hidden) {
            shownImages.add(src);
            noteFit(src, neededFit(orig));
            noteMatte(src, plainBackdrop(orig));
            if (!pending) heroCandidates.push({ img: orig, src });
          }
          imageJobs.push({
            distance: distanceFromScreen(orig),
            run: () => {
              // Never shown: a placeholder, unless the same image is shown somewhere else (then
              // it's archived anyway). The original address is kept as a record.
              if (hidden && !shownImages.has(src)) {
                copy.setAttribute('src', stand);
                copy.setAttribute('data-snaffle-original', src);
                return Promise.resolve();
              }
              return fetchAsset(src, 'asset', budget).then((ref) => {
                if (ref) copy.setAttribute('src', ref);
              });
            },
          });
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
      // A canvas (a 360° product viewer, a chart) is kept as a picture of what it shows, shrunk
      // and stored like any image (JPEG or WebP, not a PNG inside the page). The picture takes
      // the canvas's place at the size it was shown: its pixel size can differ (a square 2214 px
      // drawing shown 600 by 400), and the site's CSS for "canvas" no longer applies to it.
      let data: string | null = null;
      try {
        data = orig.width && orig.height ? orig.toDataURL() : null;
      } catch {
        /* tainted canvas: leave blank */
      }
      if (data) {
        const img = inert.createElement('img');
        for (const attr of Array.from(copy.attributes)) if (attr.name !== 'width' && attr.name !== 'height') img.setAttribute(attr.name, attr.value);
        const rect = orig.getBoundingClientRect();
        const style = getComputedStyle(orig);
        if (rect.width && rect.height) {
          img.setAttribute(
            'style',
            `${(orig.getAttribute('style') ?? '').replace(/;?\s*$/, ';')} width: ${rect.width}px; height: auto; aspect-ratio: ${rect.width} / ${rect.height}; object-fit: ${style.objectFit}; object-position: ${style.objectPosition}`,
          );
        } else {
          img.width = orig.width;
          img.height = orig.height;
        }
        copy.replaceWith(img);
        if (neverShown(orig)) {
          img.setAttribute('src', `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${orig.width}' height='${orig.height}'/%3E`);
        } else {
          const label = `snaffle:canvas-${++canvases}.png`;
          img.setAttribute('src', data);
          const longest = Math.max(orig.width, orig.height);
          const needed = Math.max(MIN_FIT, Math.ceil(Math.max(rect.width, rect.height) * SHARP));
          if (longest > needed) noteFit(label, needed);
          noteMatte(label, plainBackdrop(orig));
          heroCandidates.push({ img: orig, src: label });
          const pixelsUrl = data;
          imageJobs.push({
            distance: distanceFromScreen(orig),
            // Not stored (the clip is full): the picture stays in the page, as it was.
            run: () => fetchAsset(label, 'asset', budget, pixelsUrl).then((ref) => void (ref && img.setAttribute('src', ref))),
          });
        }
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
    } else if (orig instanceof HTMLLinkElement && /\bstylesheet\b/i.test(orig.rel) && EXTENSION_URL.test(orig.href)) {
      // Another extension's stylesheet (for its own buttons and panels on the page): of no use
      // in the saved copy, and not readable anyway.
      copy.remove();
    } else if (orig instanceof HTMLLinkElement && /\bstylesheet\b/i.test(orig.rel) && orig.href) {
      const href = orig.href;
      const media = orig.media;
      const sheet = orig.sheet as CSSStyleSheet | null;
      tasks.push(
        (async () => {
          const css = (await fetchAsset(href, 'text', budget)) ?? (sheet ? cssFromRules(sheet) : null);
          placeStyle(copy, css ? await styleFile(css, href) : { ref: null, css: '' }, media);
        })(),
      );
    } else if (orig instanceof HTMLStyleElement) {
      const text = orig.textContent ?? '';
      // CSS-in-JS libraries insert rules with insertRule, leaving the element empty.
      const css = text.trim() ? text : orig.sheet ? cssFromRules(orig.sheet as CSSStyleSheet) ?? '' : '';
      if (css.length > STYLE_FILE_MIN) {
        // Components often carry the same large stylesheet in every copy: one file for all.
        tasks.push(styleFile(css, base).then((file) => (file.ref ? placeStyle(copy, file, orig.media) : void (copy.textContent = file.css))));
      } else {
        tasks.push(
          inlineCss(css, base, budget).then((inlined) => {
            copy.textContent = inlined;
          }),
        );
      }
    }

    const style = copy.getAttribute('style');
    if (style && style.includes('url(')) {
      tasks.push(inlineCss(style, base, budget).then((s) => copy.setAttribute('style', s)));
    }
  });

  function copyShadow(orig: Element, copy: Element, depth: number) {
    const shadow = shadowRootOf(orig);
    if (!shadow || depth >= MAX_SHADOW_DEPTH || shadows.length >= MAX_SHADOW_ROOTS) return;
    const distance = distanceFromScreen(orig);
    if (distance > NEAR_SCREENS * innerHeight && distance < 1e9) return;
    const template = inert.createElement('template');
    template.setAttribute('shadowrootmode', 'open');
    template.setAttribute(SHADOW_MARK, '');
    for (const child of Array.from(shadow.childNodes)) template.content.appendChild(inert.importNode(child, true));
    // Styles a component sets from script (constructed stylesheets) become links to archived files.
    for (const sheet of shadow.adoptedStyleSheets ?? []) {
      const link = inert.createElement('link');
      link.setAttribute('rel', 'stylesheet');
      template.content.appendChild(link);
      let file = sheetFiles.get(sheet);
      if (!file) {
        file = inlineCss(cssFromRules(sheet) ?? '', base, budget).then(async (css) => ({ ref: await storeCss(css), css }));
        sheetFiles.set(sheet, file);
      }
      tasks.push(
        file.then(({ ref, css }) => {
          if (ref) return link.setAttribute('href', ref);
          const style = inert.createElement('style'); // not archived (clip too big): copy it in
          style.textContent = css;
          link.replaceWith(style);
        }),
      );
    }
    copy.prepend(template);
    shadows.push(template.content);
    copyLive(Array.from(shadow.querySelectorAll('*')), Array.from(template.content.querySelectorAll('*')), depth + 1);
  }

  copyLive(originals, copies, 0);
  // Stylesheets (with their fonts and backgrounds) first: the layout needs them. Then images,
  // nearest the screen first (the fetch queue runs in the order asked).
  await Promise.all(tasks);
  imageJobs.sort((a, b) => a.distance - b.distance);
  await Promise.all(imageJobs.map((job) => job.run()));

  // Pass 2: strip anything active, and make remaining links absolute.
  const clean = (tree: Element | DocumentFragment) => {
  tree
    .querySelectorAll(
      `script, noscript, iframe, frame, frameset, object, embed, applet, base, template:not([${SHADOW_MARK}]), ` +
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
  tree.querySelectorAll('picture source').forEach((el) => el.remove());

  // Other browser extensions put their own images and links into pages. Those addresses only
  // work inside that browser, so they'd be broken in the saved copy: drop them.
  for (const el of Array.from(tree.querySelectorAll('img, video, audio, source, link'))) {
    if (['src', 'href', 'poster'].some((name) => EXTENSION_URL.test(el.getAttribute(name) ?? ''))) el.remove();
  }

  for (const el of Array.from(tree.querySelectorAll('*'))) {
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

  };
  clean(root);
  shadows.forEach(clean);
  // Embedded frames are removed; note what they were.
  document.querySelectorAll('iframe[src], embed[src], object[data]').forEach((el) => {
    const url = el.getAttribute('src') ?? el.getAttribute('data') ?? '';
    const abs = absolute(url, base);
    if (abs && /^https?:/i.test(abs)) budget.missing.push({ url: abs, reason: 'embedded frame (e.g. video, map) not archived' });
  });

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

  if (marked) root.querySelector('body')?.append(jumpLink(marked.id));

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

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, figcaption, dt, dd, td, th';

/** The article's text with a line break between paragraphs, headings and list items (Readability's
 * textContent runs them together, so exports and previews read as one block). */
function articleText(content: string): string | null {
  const body = new DOMParser().parseFromString(content, 'text/html').body; // inert: nothing loads or runs
  const lines: string[] = [];
  for (const el of Array.from(body.querySelectorAll(BLOCKS))) {
    if (el.querySelector(BLOCKS)) continue; // the innermost blocks hold the text
    const line = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (line) lines.push(line);
  }
  const text = lines.join('\n');
  // Text outside those blocks would be lost: then use all of it, unbroken.
  const all = (body.textContent ?? '').replace(/\s+/g, '').length;
  return all && text.replace(/\s+/g, '').length >= all * 0.8 ? text : null;
}

function collapse(text: string) {
  return text.replace(/[ \t\f\v ]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// --- the site's icon ---------------------------------------------------------------------------

/** The page's icons, best first: SVG, then the size nearest 32-64px, then any other, then the
 * Apple touch icon (large), then /favicon.ico. */
function iconCandidates(): string[] {
  const scored: { url: string; score: number }[] = [];
  for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel][href]'))) {
    const rel = link.rel.toLowerCase().split(/\s+/);
    const touch = rel.some((r) => r.startsWith('apple-touch-icon'));
    if (!rel.includes('icon') && !touch) continue;
    const url = absolute(link.getAttribute('href'), document.baseURI);
    if (!url || !/^https?:/i.test(url)) continue;
    const sizes = (link.getAttribute('sizes') ?? '').toLowerCase();
    const size = Math.max(0, ...[...sizes.matchAll(/(\d+)x\d+/g)].map((m) => Number(m[1])));
    let score: number;
    if (touch) score = 4;
    else if (link.type === 'image/svg+xml' || /\.svg([?#]|$)/i.test(url) || sizes === 'any') score = 0;
    else if (size >= 32 && size <= 64) score = 1 + (size - 32) / 100;
    else if (!size) score = 2.5; // usually a 16-32px .ico or .png
    else if (size > 64) score = 2 + size / 1000;
    else score = 3 + (32 - size) / 100;
    scored.push({ url, score });
  }
  const urls = scored.sort((a, b) => a.score - b.score).map((c) => c.url);
  urls.push(new URL('/favicon.ico', location.origin).href);
  return [...new Set(urls)];
}

/** Archives the site's icon. Returns its placeholder, or null if none could be fetched. */
async function siteIcon(): Promise<string | null> {
  for (const url of iconCandidates().slice(0, 3)) {
    const res = (await browser.runtime.sendMessage({ type: 'fetch-asset', url, as: 'asset', quiet: true } satisfies FetchRequest)) as
      | FetchResult
      | undefined;
    if (res?.ok) return res.value;
  }
  return null;
}

export async function capturePage(): Promise<CapturedPage> {
  const budget: Budget = { missing: [], shown: shownCssImages(), loaded: loadedFiles(), faces: loadedFaces() };
  const article = readable();
  heroCandidates.length = 0;
  const [html, icon] = await Promise.all([snapshot(budget), siteIcon().catch(() => null)]);
  const meta = (name: string) =>
    document.querySelector<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"]`)?.content?.trim() || null;

  return {
    url: location.href,
    title: (article?.title || document.title || location.href).trim(),
    siteName: article?.siteName || meta('og:site_name'),
    byline: article?.byline || meta('author'),
    excerpt: article?.excerpt || meta('description') || meta('og:description'),
    // Readability's text when it found an article; otherwise everything visible on the page.
    text: collapse((article?.content && articleText(article.content)) || article?.textContent || document.body?.innerText || ''),
    html,
    missing: budget.missing,
    icon,
    hero: pickHero(),
  };
}
