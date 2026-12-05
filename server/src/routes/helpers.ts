import type { Context } from 'hono';
import { getFolder } from '../store/folders.ts';

/** Parses a positive integer id from a route param or form value. */
export function parseId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Form value -> folder id, or null for "No folder". Unknown ids become null. */
export function parseFolderId(value: unknown): number | null {
  const id = parseId(value);
  return id && getFolder(id) ? id : null;
}

export async function form(c: Context): Promise<Record<string, string>> {
  const body = await c.req.parseBody();
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === 'string') out[k] = v;
  return out;
}

/** Only allow redirects to paths on this site. */
export function safeNext(next: string | undefined): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}

export const isHtmx = (c: Context) => c.req.header('HX-Request') === 'true' && !c.req.header('HX-History-Restore-Request');
