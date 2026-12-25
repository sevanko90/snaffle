import { serve } from '@hono/node-server';
import { config } from './config.ts';
import { log, VERSION } from './log.ts';
import { db } from './db.ts';
import { closeAllUserData } from './userdata.ts';
import { purgeExpiredSessions } from './auth/users.ts';
import { createApp } from './app.ts';
import { prepareSetup } from './auth/setup.ts';
import { cleanTempDirs } from './backup.ts';
import { startAllMailIn, stopAllMailIn } from './mailin/watcher.ts';

const app = createApp();

purgeExpiredSessions();
setInterval(purgeExpiredSessions, 6 * 60 * 60 * 1000).unref();

cleanTempDirs();
const setupCode = prepareSetup();
const { keySource } = await import('./crypto.ts');

startAllMailIn();

const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
  log.info(`Snaffle ${VERSION} listening on :${info.port}  (public URL ${config.origin}, data ${config.dataDir})`);
  if (!setupCode && keySource === 'generated') {
    log.warn('WARNING: ENCRYPTION_KEY is not in the server settings yet. A restart will lock the server. Sign in and see Settings.');
  }
  if (setupCode) {
    log.info('Waiting for first-run setup (the setup code is shown on the console only).');
    console.log('');
    console.log('  First run: no account exists yet.');
    console.log(`  Open ${config.origin}/setup and create your account with this one-time setup code:`);
    console.log('');
    console.log(`      ${setupCode}`);
    console.log('');
    console.log('  (A new code is printed each time the server restarts until setup is done.)');
    if (keySource === 'generated') {
      console.log('  No ENCRYPTION_KEY is set, so a new key was created for you. It is shown once');
      console.log('  you have created your account (deliberately not in this log).');
    }
    console.log('');
  }
});

function shutdown() {
  log.info('Shutting down.');
  server.close();
  stopAllMailIn();
  closeAllUserData();
  db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
