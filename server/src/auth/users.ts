import { createHash, randomBytes } from 'node:crypto';
import { accountsTx, db } from '../db.ts';
import { newUserSecret, wrapUserSecret } from '../crypto.ts';
import { deleteUserData, userData } from '../userdata.ts';
import { dummyPasswordHash, hashPassword, verifyPassword } from './password.ts';

export type Role = 'admin' | 'member';

export type User = {
  id: number;
  username: string;
  password_hash: string;
  webauthn_user_id: string;
  role: Role;
  disabled: number;
  created_at: number;
  last_seen_at: number | null;
};

// Never select data_key into a User: it stays inside userdata.ts.
const COLS = 'id, username, password_hash, webauthn_user_id, role, disabled, created_at, last_seen_at';
const U_COLS = COLS.split(', ').map((c) => `u.${c}`).join(', ');

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

// --- users ---------------------------------------------------------------------------------

export function getUser(id: number): User | undefined {
  return db.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).get(id) as User | undefined;
}

export function getUserByName(username: string): User | undefined {
  return db.prepare(`SELECT ${COLS} FROM users WHERE username = ?`).get(username.trim()) as User | undefined;
}

export function userCount(): number {
  return (db.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n;
}

export function listUsers(): User[] {
  return db.prepare(`SELECT ${COLS} FROM users ORDER BY id`).all() as User[];
}

/** Throws a readable error if the username or password isn't acceptable. */
export function validateNewUser(username: string, password: string) {
  if (!/^[\w.@-]{2,64}$/.test(username.trim())) throw new Error('Username: 2-64 letters, digits, or . _ @ -');
  if (password.length < 10) throw new Error('Password must be at least 10 characters');
}

/**
 * Creates a user and their (empty) data folder. The first user on the server is the admin.
 * `inTransaction` runs just before the insert, inside the same transaction, after the slow
 * password hashing: setup uses it to refuse if someone else finished first, invites to claim
 * the invite exactly once.
 */
export async function createUser(
  username: string,
  password: string,
  options: { onlyIfFirst?: boolean; inTransaction?: () => void } = {},
): Promise<User> {
  validateNewUser(username, password);
  const name = username.trim();
  if (getUserByName(name)) throw new Error(`The username "${name}" is taken`);
  const hash = await hashPassword(password);
  const id = accountsTx(() => {
    const first = userCount() === 0;
    if (options.onlyIfFirst && !first) throw new Error('Setup has already been completed');
    if (getUserByName(name)) throw new Error(`The username "${name}" is taken`);
    options.inTransaction?.();
    const { lastInsertRowid } = db
      .prepare('INSERT INTO users (username, password_hash, webauthn_user_id, role, data_key) VALUES (?, ?, ?, ?, ?)')
      .run(name, hash, randomBytes(32).toString('base64url'), first ? 'admin' : 'member', wrapUserSecret(newUserSecret()));
    return Number(lastInsertRowid);
  });
  userData(id); // creates their database and folders now, so problems show up at sign-up
  return getUser(id)!;
}

export async function setPassword(userId: number, password: string) {
  if (password.length < 10) throw new Error('Password must be at least 10 characters');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), userId);
}

/** Returns the user if the credentials are valid and the account is enabled. Always does a full hash comparison. */
export async function checkCredentials(username: string, password: string): Promise<User | null> {
  const user = getUserByName(username);
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyPasswordHash()));
  return user && ok && !user.disabled ? user : null;
}

/** Disabling signs the user out everywhere (website and extensions) and blocks sign-in. */
export function setDisabled(userId: number, disabled: boolean) {
  accountsTx(() => {
    db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, userId);
    if (disabled) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM api_tokens WHERE user_id = ?').run(userId);
    }
  });
}

/** Deletes the account and all its data. Not reversible. */
export function deleteUser(userId: number) {
  db.prepare('DELETE FROM users WHERE id = ?').run(userId); // sessions, tokens, passkeys cascade
  deleteUserData(userId);
}

/** Records activity, at most every few minutes, for the admin's overview. */
function touch(user: User) {
  const now = Math.floor(Date.now() / 1000);
  if (!user.last_seen_at || now - user.last_seen_at > 300) {
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
  }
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
  const user = db
    .prepare(
      `SELECT ${U_COLS} FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > unixepoch() AND u.disabled = 0`,
    )
    .get(sha256(token)) as User | undefined;
  if (user) touch(user);
  return user;
}

export function deleteSession(token: string) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

/** Signs out everywhere except the given session (used after a password change). */
export function deleteOtherSessions(userId: number, keepToken: string) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(keepToken));
}

export function deleteAllSessions(userId: number) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= unixepoch()').run();
  db.prepare('DELETE FROM reset_links WHERE expires_at <= unixepoch()').run();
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
    .prepare(`SELECT ${U_COLS} FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND u.disabled = 0`)
    .get(hash) as User | undefined;
  if (user) {
    db.prepare('UPDATE api_tokens SET last_used_at = unixepoch() WHERE token_hash = ?').run(hash);
    touch(user);
  }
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
