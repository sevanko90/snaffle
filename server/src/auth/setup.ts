import { randomInt, timingSafeEqual } from 'node:crypto';
import { userCount } from './users.ts';

// First-run setup. While no user exists, the website shows a setup page that creates the
// first account. To stop whoever reaches a fresh server first from claiming it, the same form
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

export function finishSetup() {
  setupCode = null;
}
