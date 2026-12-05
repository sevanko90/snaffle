import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { userCount } from './users.ts';

// First-run setup. While no user exists, the website shows a setup page that creates the
// first account. To stop whoever reaches a fresh server first from claiming it, the page also
// asks for a one-time code that is only printed in the server log.

let setupCode: string | null = null;

export function needsSetup(): boolean {
  return userCount() === 0;
}

/** Called at startup. Returns the code to print, or null if setup is already done. */
export function prepareSetup(): string | null {
  if (!needsSetup()) return null;
  // 12 digits shown as 4-4-4: easy to read out of a log, ~40 bits, and guessing is throttled.
  const digits = Array.from({ length: 12 }, () => randomInt(10)).join('');
  setupCode = `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
  return setupCode;
}

export function checkSetupCode(input: string): boolean {
  if (!setupCode) return false;
  const a = Buffer.from(input.replace(/\D/g, ''));
  const b = Buffer.from(setupCode.replace(/\D/g, ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

// After the code is entered, the browser gets a setup-session cookie, so the next screen
// (which shows the encryption key) and its forms don't need the code again.
let setupSession: { token: string; expires: number } | null = null;
const SETUP_SESSION_MS = 30 * 60 * 1000;

export function startSetupSession(): string {
  setupSession = { token: randomBytes(32).toString('base64url'), expires: Date.now() + SETUP_SESSION_MS };
  return setupSession.token;
}

export function checkSetupSession(token: string | undefined): boolean {
  if (!token || !setupSession || setupSession.expires < Date.now()) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(setupSession.token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function finishSetup() {
  setupCode = null;
  setupSession = null;
}
