import { db } from '../db.ts';
import { deleteAllSessions, newToken, setPassword, sha256 } from './users.ts';

// Invite-only sign-up: the admin creates a link, sends it to a friend, and the link lets one
// person create an account. Password-reset links work the same way for an existing account.
// Links hold a random token; only its hash is stored, so a copy of users.db can't be used to
// sign up or reset a password.

export const INVITE_DAYS = 7;
export const RESET_HOURS = 24;

export type Invite = {
  id: number;
  note: string;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  used_by_name: string | null;
};

/** Creates an invite and returns the token for its link (shown once). */
export function createInvite(createdBy: number, note: string): string {
  const token = newToken();
  db.prepare('INSERT INTO invites (token_hash, note, created_by, expires_at) VALUES (?, ?, ?, unixepoch() + ?)').run(
    sha256(token),
    note.trim().slice(0, 120),
    createdBy,
    INVITE_DAYS * 86400,
  );
  return token;
}

/** Recent invites: unused ones, and ones used or expired in the last 30 days. */
export function listInvites(): Invite[] {
  return db
    .prepare(
      `SELECT i.id, i.note, i.created_at, i.expires_at, i.used_at, u.username AS used_by_name
       FROM invites i LEFT JOIN users u ON u.id = i.used_by
       WHERE i.used_at IS NULL AND i.expires_at > unixepoch() - 30 * 86400
          OR i.used_at > unixepoch() - 30 * 86400
       ORDER BY i.created_at DESC`,
    )
    .all() as Invite[];
}

export function revokeInvite(id: number) {
  db.prepare('DELETE FROM invites WHERE id = ? AND used_at IS NULL').run(id);
}

/** True if the token belongs to an unused, unexpired invite. */
export function inviteIsValid(token: string): boolean {
  return !!db
    .prepare('SELECT 1 FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > unixepoch()')
    .get(sha256(token));
}

/**
 * Marks the invite used by `userId`. Call inside the transaction that creates the user, so an
 * invite can't be used twice even by two simultaneous sign-ups. Throws if it's no longer valid.
 */
export function claimInvite(token: string) {
  const { changes } = db
    .prepare('UPDATE invites SET used_at = unixepoch() WHERE token_hash = ? AND used_at IS NULL AND expires_at > unixepoch()')
    .run(sha256(token));
  if (changes !== 1) throw new Error('This invite link has expired or has already been used. Ask for a new one.');
}

/** Records who used an invite, once their account exists. */
export function recordInviteUser(token: string, userId: number) {
  db.prepare('UPDATE invites SET used_by = ? WHERE token_hash = ?').run(userId, sha256(token));
}

// --- password reset ------------------------------------------------------------------------

/** Creates a reset link for a user (replacing any earlier one) and returns its token. */
export function createResetLink(userId: number): string {
  const token = newToken();
  db.prepare('DELETE FROM reset_links WHERE user_id = ?').run(userId);
  db.prepare('INSERT INTO reset_links (token_hash, user_id, expires_at) VALUES (?, ?, unixepoch() + ?)').run(
    sha256(token),
    userId,
    RESET_HOURS * 3600,
  );
  return token;
}

/** The username a valid reset link is for, or undefined. */
export function resetLinkUser(token: string): { id: number; username: string } | undefined {
  return db
    .prepare(
      `SELECT u.id, u.username FROM reset_links r JOIN users u ON u.id = r.user_id
       WHERE r.token_hash = ? AND r.expires_at > unixepoch() AND u.disabled = 0`,
    )
    .get(sha256(token)) as { id: number; username: string } | undefined;
}

/** Sets the new password, uses up the link, and signs the user out of other browsers. */
export async function useResetLink(token: string, password: string): Promise<{ id: number; username: string }> {
  const user = resetLinkUser(token);
  if (!user) throw new Error('This reset link has expired or has already been used. Ask for a new one.');
  await setPassword(user.id, password);
  db.prepare('DELETE FROM reset_links WHERE user_id = ?').run(user.id);
  deleteAllSessions(user.id);
  return user;
}
