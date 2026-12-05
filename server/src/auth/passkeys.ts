import { randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { config } from '../config.ts';
import { db } from '../db.ts';
import { getUser, type User } from './users.ts';

// Passkeys with no identity provider: this server is its own WebAuthn relying party.
// Challenges are kept in memory (single container) and expire after five minutes.

type Pending = { challenge: string; userId?: number; expires: number };
const pending = new Map<string, Pending>();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function remember(entry: Omit<Pending, 'expires'>): string {
  const now = Date.now();
  for (const [key, value] of pending) if (value.expires < now) pending.delete(key);
  const key = randomBytes(18).toString('base64url');
  pending.set(key, { ...entry, expires: now + CHALLENGE_TTL_MS });
  return key;
}

function take(key: string | undefined): Pending | undefined {
  if (!key) return undefined;
  const entry = pending.get(key);
  pending.delete(key);
  return entry && entry.expires > Date.now() ? entry : undefined;
}

export type Passkey = {
  id: string;
  user_id: number;
  public_key: Uint8Array;
  counter: number;
  transports: string | null;
  name: string;
  created_at: number;
  last_used_at: number | null;
};

export function listPasskeys(userId: number): Passkey[] {
  return db.prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at').all(userId) as Passkey[];
}

export function deletePasskey(userId: number, id: string) {
  db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(id, userId);
}

// --- registration (signed-in user adds a passkey) --------------------------------------------

export async function startRegistration(user: User) {
  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpId,
    userName: user.username,
    userID: Buffer.from(user.webauthn_user_id, 'base64url'),
    attestationType: 'none',
    excludeCredentials: listPasskeys(user.id).map((p) => ({
      id: p.id,
      transports: p.transports ? JSON.parse(p.transports) : undefined,
    })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  });
  const key = remember({ challenge: options.challenge, userId: user.id });
  return { key, options };
}

export async function finishRegistration(user: User, key: string, response: any, name: string) {
  const entry = take(key);
  if (!entry || entry.userId !== user.id) throw new Error('Passkey request expired. Try again.');
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: entry.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpId,
    requireUserVerification: false,
  });
  if (!result.verified) throw new Error('Passkey could not be verified');
  const { credential } = result.registrationInfo;
  db.prepare(
    'INSERT INTO passkeys (id, user_id, public_key, counter, transports, name) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    credential.id,
    user.id,
    Buffer.from(credential.publicKey),
    credential.counter,
    credential.transports ? JSON.stringify(credential.transports) : null,
    name.trim().slice(0, 80) || 'Passkey',
  );
}

// --- sign-in (discoverable credential, no username needed) ------------------------------------

export async function startLogin() {
  const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'preferred' });
  const key = remember({ challenge: options.challenge });
  return { key, options };
}

export async function finishLogin(key: string, response: any): Promise<User> {
  const entry = take(key);
  if (!entry) throw new Error('Passkey request expired. Try again.');
  const passkey = db.prepare('SELECT * FROM passkeys WHERE id = ?').get(String(response?.id ?? '')) as
    | Passkey
    | undefined;
  if (!passkey) throw new Error('This passkey is not registered here');
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: entry.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpId,
    requireUserVerification: false,
    credential: {
      id: passkey.id,
      publicKey: new Uint8Array(passkey.public_key),
      counter: passkey.counter,
      transports: passkey.transports ? JSON.parse(passkey.transports) : undefined,
    },
  });
  if (!result.verified) throw new Error('Passkey could not be verified');
  db.prepare('UPDATE passkeys SET counter = ?, last_used_at = unixepoch() WHERE id = ?').run(
    result.authenticationInfo.newCounter,
    passkey.id,
  );
  const user = getUser(passkey.user_id);
  if (!user) throw new Error('User not found');
  if (user.disabled) throw new Error('This account has been disabled.');
  return user;
}
