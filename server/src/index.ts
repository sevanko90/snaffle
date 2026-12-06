// Entry point. Loads the server inside a try so configuration problems print a clear message,
// not a stack trace. If data exists but no ENCRYPTION_KEY is set, a locked placeholder server
// runs instead, explaining what to do.
import './privileges.ts'; // first: stop being root (see there)
import { LockedError } from './crypto.ts';

try {
  await import('./server.ts');
} catch (err) {
  if (err instanceof LockedError) {
    const { startLockedServer } = await import('./locked.ts');
    startLockedServer();
  } else {
    // Logged to the file too, when the data folder is usable; the console always gets it.
    const logger = await import('./log.ts').then((m) => m.log, () => undefined);
    if (logger) logger.error(`Snaffle could not start: ${(err as Error).message}`);
    else console.error(`\nSnaffle could not start:\n\n${(err as Error).message}\n`);
    process.exit(1);
  }
}
