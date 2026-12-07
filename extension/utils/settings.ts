import { browser } from 'wxt/browser';

export type Settings = {
  serverUrl: string;
  token: string;
  username: string;
  lastFolderId: string; // '' = no folder (before Extension 0.4: the one folder)
  /** The folders the last clip went into, ids separated by spaces (from Extension 0.4). */
  lastFolderIds: string;
};

const DEFAULTS: Settings = { serverUrl: '', token: '', username: '', lastFolderId: '', lastFolderIds: '' };

/**
 * Servers. Each has its own sign-in; clips go to the active one (switched from the popup). The
 * first server ('main') keeps the original unprefixed storage keys, so sign-ins from before
 * multiple servers carry over.
 */
export type Slot = string;
export const DEV_BUILD = import.meta.env.DEV;
export const LOCAL_DEFAULT_URL = 'http://localhost:8787';
const MAIN: Slot = 'main';
const LIST_KEY = 'servers';
const ACTIVE_KEY = 'activeServer';

const key = (slot: Slot, name: keyof Settings) => (slot === MAIN ? name : `server.${slot}.${name}`);
const NAMES = Object.keys(DEFAULTS) as (keyof Settings)[];

/** All servers, in the order added. There's always at least one. */
export async function listSlots(): Promise<Slot[]> {
  const stored = (await browser.storage.local.get(LIST_KEY))[LIST_KEY];
  return Array.isArray(stored) && stored.length ? (stored as Slot[]) : [MAIN];
}

export async function addSlot(): Promise<Slot> {
  const slot = crypto.randomUUID().slice(0, 8);
  await browser.storage.local.set({ [LIST_KEY]: [...(await listSlots()), slot] });
  return slot;
}

/** Forgets a server (sign out first). The last one can't be removed, only signed out. */
export async function removeSlot(slot: Slot) {
  const slots = await listSlots();
  if (slots.length <= 1) return;
  const rest = slots.filter((s) => s !== slot);
  await browser.storage.local.remove(NAMES.map((n) => key(slot, n)));
  await browser.storage.local.set({ [LIST_KEY]: rest });
  if ((await getActiveSlot()) === slot) await setActiveSlot(rest[0]!);
}

export async function getActiveSlot(): Promise<Slot> {
  const slots = await listSlots();
  const stored = (await browser.storage.local.get(ACTIVE_KEY))[ACTIVE_KEY];
  return slots.includes(stored as Slot) ? (stored as Slot) : slots[0]!;
}

export async function setActiveSlot(slot: Slot) {
  await browser.storage.local.set({ [ACTIVE_KEY]: slot });
}

/** A short name for a server: its host, or a placeholder until it's signed in. */
export function serverLabel(s: Settings): string {
  return s.serverUrl ? new URL(s.serverUrl).host : 'New server';
}

/** Settings of a server (default: the one clips currently go to). */
export async function getSettings(slot?: Slot): Promise<Settings> {
  const s = slot ?? (await getActiveSlot());
  const stored = await browser.storage.local.get(NAMES.map((n) => key(s, n)));
  const result = { ...DEFAULTS };
  for (const n of NAMES) {
    const v = stored[key(s, n)];
    if (typeof v === 'string') result[n] = v;
  }
  return result;
}

export async function saveSettings(patch: Partial<Settings>, slot?: Slot) {
  const s = slot ?? (await getActiveSlot());
  const entries = Object.entries(patch).map(([n, v]) => [key(s, n as keyof Settings), v]);
  await browser.storage.local.set(Object.fromEntries(entries));
}

export function normaliseServerUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return new URL(withScheme).origin;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * The server no longer accepts this browser's token (revoked, account disabled, or the server's
 * data was reset): forget it, so the popup and options show the server as signed out.
 */
export async function forgetSignIn(slot: Slot) {
  await saveSettings({ token: '', username: '' }, slot);
}

/** An error message that names the server, so it's clear which one refused (with several). */
export function serverError(serverUrl: string, status: number, error?: string) {
  const host = new URL(serverUrl).host;
  return status === 401 ? `${host} didn't accept this browser's sign-in: ${error ?? 'not signed in'}` : `${host}: ${error ?? `server error (${status})`}`;
}

/** Calls the server API with the saved token (of the given slot, or the active one). */
export async function api<T>(path: string, init: { method?: string; body?: unknown; slot?: Slot } = {}): Promise<T> {
  const slot = init.slot ?? (await getActiveSlot());
  const { serverUrl, token } = await getSettings(slot);
  if (!serverUrl || !token) throw new ApiError('Not set up. Open the extension options to sign in.', 401);
  let res: Response;
  try {
    res = await fetch(`${serverUrl}/api${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(`Can't reach ${serverUrl}. Is the server running?`, 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401) await forgetSignIn(slot);
  if (!res.ok) throw new ApiError(serverError(serverUrl, res.status, data.error), res.status);
  return data as T;
}
