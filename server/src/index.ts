// Entry point. Loads the server inside a try so configuration problems (missing or wrong
// ENCRYPTION_KEY, data on a network filesystem, ...) print a clear message, not a stack trace.
try {
  await import('./server.ts');
} catch (err) {
  console.error(`\nSnaffle could not start:\n\n${(err as Error).message}\n`);
  process.exit(1);
}
