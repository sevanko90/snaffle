// Slows down password guessing: after MAX_FAILURES failed logins for a key (IP or username)
// within WINDOW_MS, further attempts are refused until the window passes.
const MAX_FAILURES = 8;
const WINDOW_MS = 15 * 60 * 1000;
const failures = new Map<string, { count: number; first: number }>();

export function isLockedOut(...keys: string[]): boolean {
  const now = Date.now();
  return keys.some((key) => {
    const f = failures.get(key);
    if (!f) return false;
    if (now - f.first > WINDOW_MS) {
      failures.delete(key);
      return false;
    }
    return f.count >= MAX_FAILURES;
  });
}

export function recordFailure(...keys: string[]) {
  const now = Date.now();
  for (const key of keys) {
    const f = failures.get(key);
    if (!f || now - f.first > WINDOW_MS) failures.set(key, { count: 1, first: now });
    else f.count++;
  }
}

export function clearFailures(...keys: string[]) {
  for (const key of keys) failures.delete(key);
}
