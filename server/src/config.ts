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
};

export const dbPath = () => path.join(config.dataDir, 'clips.db');
export const pagesDir = () => path.join(config.dataDir, 'pages');
export const assetsDir = () => path.join(config.dataDir, 'assets');
