// Entry point. Loads the server inside a try so configuration problems print a clear message,
// not a stack trace. If data exists but no ENCRYPTION_KEY is set, a locked placeholder server
// runs instead, explaining what to do.
import { LockedError } from './crypto.ts';

try {
  await import('./server.ts');
} catch (err) {
  if (err instanceof LockedError) {
    const { startLockedServer } = await import('./locked.ts');
    startLockedServer();
  } else {
    console.error(`\nSnaffle could not start:\n\n${(err as Error).message}\n`);
    process.exit(1);
  }
}
