import path from 'node:path';

const publicUrl = new URL(process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8787}`);

export const config = {
  port: Number(process.env.PORT ?? 8787),
  dataDir: process.env.DATA_DIR ?? path.resolve('data'),
  /** Public origin the site is reached at. Used for passkeys and cookie security. */
  publicUrl,
  origin: publicUrl.origin,
  rpId: publicUrl.hostname,
  rpName: process.env.RP_NAME ?? 'Snaffle',
  secureCookies: publicUrl.protocol === 'https:',
  allowNetworkFs: process.env.ALLOW_NETWORK_FS === '1',
  /** Secret that encrypts the database and saved pages. Required; see crypto.ts. */
  encryptionKey: process.env.ENCRYPTION_KEY ?? '',
  /** Largest clip upload accepted (bytes). */
  maxClipBytes: Number(process.env.MAX_CLIP_MB ?? 256) * 1024 * 1024,
  /** Sharing by link (SHARING=off turns it off for the whole server: links stop working). */
  sharing: (process.env.SHARING ?? 'on').toLowerCase() !== 'off',
};

// Layout of the data folder:
//   users.db                         accounts: users, sessions, tokens, passkeys, invites
//   userdata/<user id>/clips.db      one user's clips, notes and folders
//   userdata/<user id>/pages/ab/cd/  their saved pages
//   userdata/<user id>/assets/       their archived images and fonts
export const accountsDbPath = () => path.join(config.dataDir, 'users.db');
export const userDataRoot = () => path.join(config.dataDir, 'userdata');
export const userDir = (userId: number) => path.join(userDataRoot(), String(userId));

/** Database of the single-user version (before multi-user); not supported, see db.ts. */
export const legacyDbPath = () => path.join(config.dataDir, 'clips.db');
