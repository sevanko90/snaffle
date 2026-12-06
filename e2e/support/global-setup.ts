import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveFixtures } from './fixture-server.ts';
import { CDN_PORT, EXTENSION_DIR, PASSWORD, ROOT, SERVER_PORT, SERVER_URL, SITE_PORT, STATE_FILE, USERNAME } from './env.ts';

const TSX = join(ROOT, 'node_modules/.bin/tsx');

/** A throwaway Snaffle server (its own data folder), the fixture sites, and the test account. */
export default async function globalSetup() {
  if (!existsSync(join(EXTENSION_DIR, 'manifest.json'))) {
    throw new Error(`No built extension at ${EXTENSION_DIR}. Run: npm run build -w extension`);
  }
  const dataDir = mkdtempSync(join(tmpdir(), 'snaffle-e2e-'));
  const env = {
    ...process.env,
    DATA_DIR: dataDir,
    PORT: String(SERVER_PORT),
    PUBLIC_URL: SERVER_URL,
    ENCRYPTION_KEY: 'regression-suite-only-insecure-key',
    CHOKIDAR_USEPOLLING: 'false',
  };
  const token = execFileSync(TSX, [join(ROOT, 'e2e/support/seed.ts'), USERNAME, PASSWORD], { cwd: join(ROOT, 'server'), env }).toString().trim();
  writeFileSync(STATE_FILE, JSON.stringify({ token }));

  const server: ChildProcess = spawn(TSX, ['src/index.ts'], { cwd: join(ROOT, 'server'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout?.on('data', (d) => (log += d));
  server.stderr?.on('data', (d) => (log += d));
  const ready = Date.now() + 30_000;
  for (;;) {
    try {
      if ((await fetch(`${SERVER_URL}/healthz`)).ok) break;
    } catch {}
    if (Date.now() > ready || server.exitCode !== null) throw new Error(`Snaffle server didn't start:\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }

  const site = await serveFixtures(SITE_PORT);
  const cdn = await serveFixtures(CDN_PORT, { cors: true });

  return async () => {
    site.close();
    cdn.close();
    server.kill();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(STATE_FILE, { force: true });
  };
}
