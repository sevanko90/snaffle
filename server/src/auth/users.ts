import { createHash, randomBytes } from 'node:crypto';
import { db } from '../db.ts';
import { dummyPasswordHash, hashPassword, verifyPassword } from './password.ts';

export type User = { id: number; username: string; password_hash: string; webauthn_user_id: string };

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

// --- users ---------------------------------------------------------------------------------

export function getUser(id: number): User | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as User | undefined;
}

export function getUserByName(username: string): User | undefined {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username.trim()) as User | undefined;
}

export function userCount(): number {
  return (db.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n;
}

/**
 * Creates a user. With `onlyIfFirst`, refuses if any user exists; the check runs after the
 * (slow, async) hashing and immediately before the insert, so two racing setup requests
 * can't both succeed.
 */
/** Throws a readable error if the username or password isn't acceptable. */
export function validateNewUser(username: string, password: string) {
  if (!/^[\w.@-]{2,64}$/.test(username.trim())) throw new Error('Username: 2-64 letters, digits, or . _ @ -');
  if (password.length < 10) throw new Error('Password must be at least 10 characters');
}

export async function createUser(username: string, password: string, onlyIfFirst = false): Promise<User> {
  validateNewUser(username, password);
  const name = username.trim();
  if (getUserByName(name)) throw new Error(`User "${name}" already exists`);
  const hash = await hashPassword(password);
  if (onlyIfFirst && userCount() > 0) throw new Error('Setup has already been completed');
  const webauthnId = randomBytes(32).toString('base64url');
  const { lastInsertRowid } = db
    .prepare('INSERT INTO users (username, password_hash, webauthn_user_id) VALUES (?, ?, ?)')
    .run(name, hash, webauthnId);
  return getUser(Number(lastInsertRowid))!;
}

export async function setPassword(userId: number, password: string) {
  if (password.length < 10) throw new Error('Password must be at least 10 characters');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), userId);
}

/** Returns the user if the credentials are valid. Always does a full hash comparison. */
export async function checkCredentials(username: string, password: string): Promise<User | null> {
  const user = getUserByName(username);
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyPasswordHash()));
  return user && ok ? user : null;
}

// --- website sessions ----------------------------------------------------------------------

export const SESSION_DAYS = 30;

export function createSession(userId: number): string {
  const token = newToken();
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, unixepoch() + ?)`).run(
    sha256(token),
    userId,
    SESSION_DAYS * 86400,
  );
  return token;
}

export function sessionUser(token: string): User | undefined {
  return db
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > unixepoch()`,
    )
    .get(sha256(token)) as User | undefined;
}

export function deleteSession(token: string) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

/** Signs out everywhere except the given session (used after a password change). */
export function deleteOtherSessions(userId: number, keepToken: string) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(keepToken));
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= unixepoch()').run();
}

// --- extension API tokens ------------------------------------------------------------------

export type ApiToken = { id: number; name: string; created_at: number; last_used_at: number | null };

export function createApiToken(userId: number, name: string): string {
  const token = `snf_${newToken()}`;
  db.prepare('INSERT INTO api_tokens (user_id, name, token_hash) VALUES (?, ?, ?)').run(
    userId,
    name.trim().slice(0, 80) || 'Browser extension',
    sha256(token),
  );
  return token;
}

export function apiTokenUser(token: string): User | undefined {
  const hash = sha256(token);
  const user = db
    .prepare(`SELECT u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`)
    .get(hash) as User | undefined;
  if (user) db.prepare('UPDATE api_tokens SET last_used_at = unixepoch() WHERE token_hash = ?').run(hash);
  return user;
}

export function listApiTokens(userId: number): ApiToken[] {
  return db
    .prepare('SELECT id, name, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as ApiToken[];
}

export function deleteApiToken(userId: number, id: number) {
  db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(id, userId);
}

export function deleteApiTokenByValue(token: string) {
  db.prepare('DELETE FROM api_tokens WHERE token_hash = ?').run(sha256(token));
}
