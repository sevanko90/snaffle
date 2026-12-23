import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import os from 'node:os';
import { pictureSize } from '../store/assets.ts';
import { pictureType } from '../notefiles.ts';

// Pictures an email shows from the web, fetched once as it's saved (only for mail sent to the
// address with +p or -p). Whoever wrote the email chose these addresses, so they mustn't be a way
// to reach what only this server can: its own machine, the home network, a cloud host's metadata.
// Each host name is looked up here, only public addresses are kept, and the connection goes to
// those same addresses (looking the name up again could give another answer). Redirects go
// through all of it again. No cookies, sign-ins or referrer are sent.

const MB = 1024 * 1024;
export const MAX_PICTURES = 50;
const MAX_PICTURE_BYTES = 20 * MB;
const MAX_TOTAL_BYTES = 50 * MB;
const MAX_REDIRECTS = 5;
const AT_ONCE = 4;
const PICTURE_TIMEOUT_MS = 15_000;
const TOTAL_TIMEOUT_MS = 60_000;

// --- which addresses are public ------------------------------------------------------------------

const PRIVATE_V4: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ['168.63.129.16', 32], // Azure's host service: a public address that only its own machines reach
];
// Within 2000::/3 (all else in IPv6 is refused, IPv4 written as IPv6 included): special uses,
// documentation, and 6to4, which wraps an IPv4 address.
const PRIVATE_V6: [string, number][] = [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]];

const blocked = new BlockList();
for (const [net, bits] of PRIVATE_V4) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of PRIVATE_V6) blocked.addSubnet(net, bits, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** The networks this machine is on: with IPv6, a home network's addresses are public ones. */
function onOwnNetwork(ip: string, family: 'ipv4' | 'ipv6'): boolean {
  const own = new BlockList();
  for (const a of Object.values(os.networkInterfaces()).flatMap((i) => i ?? [])) {
    const bits = Number(a.cidr?.split('/')[1]);
    if (a.family.toLowerCase() === family && Number.isInteger(bits)) own.addSubnet(a.address, bits, family);
  }
  return own.check(ip, family);
}

export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (!v || ip.includes('%')) return false;
  const family = v === 4 ? 'ipv4' : 'ipv6';
  if (v === 6 && !globalV6.check(ip, family)) return false;
  return !blocked.check(ip, family) && !onOwnNetwork(ip, family);
}

// --- fetching ------------------------------------------------------------------------------------

/** Replaced in tests only: they serve from localhost, on any port. */
export type FetchOptions = {
  resolve?: (host: string) => Promise<string[]>;
  isAllowed?: (ip: string) => boolean;
  anyPort?: boolean;
  maxBytes?: number;
  maxTotalBytes?: number;
  timeoutMs?: number;
};

const resolveAll = async (host: string) => (await dns.promises.lookup(host, { all: true })).map((a) => a.address);

/** An <img src> as a web address (//host/x is https); null if it isn't one. */
export function webAddress(src: string): string | null {
  try {
    const url = new URL(src.trim().replace(/^\/\//, 'https://'));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Rejects when the signal aborts, for what can't be aborted itself (a DNS lookup). */
function orAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** One request, to a checked address: the picture's bytes, or where it redirects to. */
async function request(url: URL, signal: AbortSignal, spend: (bytes: number) => void, o: FetchOptions): Promise<Buffer | { location: string }> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('not a web address');
  if (url.username || url.password) throw new Error('has a sign-in in it');
  if (url.port && !o.anyPort) throw new Error('not a standard port');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(host) ? [host] : await orAbort((o.resolve ?? resolveAll)(host), signal);
  const addresses = found.filter(o.isAllowed ?? isPublicAddress).map((address) => ({ address, family: isIP(address) }));
  if (!addresses.length) throw new Error('not a public address');

  // The connection uses the addresses just checked, never a second lookup.
  const lookup: LookupFunction = (_host, opts, cb) => {
    if (opts.all) cb(null, addresses);
    else cb(null, addresses[0]!.address, addresses[0]!.family);
  };
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        agent: false,
        lookup,
        signal,
        headers: { Accept: 'image/png,image/jpeg,image/gif,image/webp', 'Accept-Encoding': 'identity', 'User-Agent': 'Mozilla/5.0 (compatible; Snaffle)' },
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });
  try {
    const status = res.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) return { location: res.headers.location };
    if (status !== 200) throw new Error(`answered ${status}`);
    const max = o.maxBytes ?? MAX_PICTURE_BYTES;
    if (Number(res.headers['content-length']) > max) throw new Error('too big');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > max) throw new Error('too big');
      spend(chunk.length);
      chunks.push(chunk);
    }
    const content = Buffer.concat(chunks);
    // Judged by its bytes, not what the server calls it. No SVG: it can hold scripts.
    if (!pictureType(content)) throw new Error('not a picture');
    return content;
  } finally {
    res.destroy();
  }
}

async function fetchPicture(address: string, signal: AbortSignal, spend: (bytes: number) => void, o: FetchOptions): Promise<Buffer> {
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const got = await request(url, signal, spend, o);
    if (Buffer.isBuffer(got)) return got;
    url = new URL(got.location, url);
  }
  throw new Error('too many redirects');
}

/** What became of each address: the picture, 'pixel' (nothing to see: a tracker or spacer) or 'failed'. */
export type Fetched = Map<string, Buffer | 'pixel' | 'failed'>;

/** Fetches the pictures, a few at a time, within limits of number, size and time. Never throws. */
export async function fetchPictures(addresses: readonly string[], o: FetchOptions = {}): Promise<Fetched> {
  const all = [...new Set(addresses)];
  const out: Fetched = new Map(all.map((a) => [a, 'failed']));
  const queue = all.slice(0, MAX_PICTURES);
  const deadline = AbortSignal.timeout(TOTAL_TIMEOUT_MS);
  let left = o.maxTotalBytes ?? MAX_TOTAL_BYTES;
  const spend = (bytes: number) => {
    left -= bytes;
    if (left < 0) throw new Error('too much in all');
  };
  const worker = async () => {
    for (let a = queue.shift(); a !== undefined && left > 0 && !deadline.aborted; a = queue.shift()) {
      try {
        const signal = AbortSignal.any([deadline, AbortSignal.timeout(o.timeoutMs ?? PICTURE_TIMEOUT_MS)]);
        const content = await fetchPicture(a, signal, spend, o);
        const size = pictureSize(content);
        out.set(a, size && (size.width <= 2 || size.height <= 2) ? 'pixel' : content);
      } catch {
        // Stays 'failed'. Not logged: the address is part of someone's email.
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return out;
}
