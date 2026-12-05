import { browser } from 'wxt/browser';

export type Settings = {
  serverUrl: string;
  token: string;
  username: string;
  lastThemeId: string; // '' = no theme
};

const DEFAULTS: Settings = { serverUrl: '', token: '', username: '', lastThemeId: '' };

export async function getSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...(stored as Partial<Settings>) };
}

export async function saveSettings(patch: Partial<Settings>) {
  await browser.storage.local.set(patch);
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

/** Calls the server API with the saved token. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { serverUrl, token } = await getSettings();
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
  if (!res.ok) throw new ApiError(data.error ?? `Server error (${res.status})`, res.status);
  return data as T;
}
