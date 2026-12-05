// "Is this the same page?" for clips: two addresses match when they differ only in things that
// don't change the page: http/https, www., a trailing slash, the #fragment, the order of query
// parameters, or tracking parameters (utm_*, fbclid and friends).

const TRACKING = new Set([
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid', 'twclid', 'ttclid',
  'li_fat_id', 'igshid', 'igsh', 'mc_cid', 'mc_eid', 'mkt_tok', '_hsenc', '_hsmi', '__hstc', '__hssc',
  '__hsfp', 'hsctatracking', 'vero_id', 'vero_conv', 'oly_anon_id', 'oly_enc_id', 'rb_clickid',
  's_cid', 'cmpid', 'ito', 'ref', 'ref_src', 'ref_url', 'referrer', 'source', 'share', 'si',
  'spm', 'scm', '_ga', '_gl', 'ncid', 'sr_share', 'smid', 'smtyp',
]);
const isTracking = (name: string) => {
  const n = name.toLowerCase();
  return n.startsWith('utm_') || n.startsWith('pk_') || n.startsWith('mtm_') || TRACKING.has(n);
};

/** The address without tracking parameters or the #fragment: what's saved for a new clip. */
export function cleanUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    for (const name of [...u.searchParams.keys()]) if (isTracking(name)) u.searchParams.delete(name);
    if (![...u.searchParams.keys()].length) u.search = '';
    return u.toString();
  } catch {
    return url;
  }
}

/** A key that's equal for addresses of the same page (see above); null if it isn't a web address. */
export function urlKey(url: string): string | null {
  let u: URL;
  try {
    u = new URL(cleanUrl(url));
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const port = u.port ? `:${u.port}` : '';
  const path = u.pathname.replace(/\/+$/, '') || '/';
  u.searchParams.sort();
  const query = u.searchParams.toString();
  return `${host}${port}${path}${query ? `?${query}` : ''}`;
}

/**
 * Address prefixes that every address with the same key starts with (both schemes, with and
 * without www.), so the url index can narrow the search before comparing keys.
 */
export function urlPrefixes(url: string): string[] {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const port = u.port ? `:${u.port}` : '';
  const path = u.pathname.replace(/\/+$/, '');
  return ['http', 'https'].flatMap((scheme) => [`${scheme}://${host}${port}${path}`, `${scheme}://www.${host}${port}${path}`]);
}
