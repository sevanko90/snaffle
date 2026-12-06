import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where things run during a regression run. The server and fixture sites live only for the run. */
export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const EXTENSION_DIR = join(ROOT, 'extension/.output/chrome-mv3');
export const FIXTURES_DIR = join(ROOT, 'e2e/fixtures');
export const SERVER_PORT = 8799;
export const SERVER_URL = `http://localhost:${SERVER_PORT}`;
/** The fixture site, and a second origin for its "CDN" (cross-origin images, fonts, styles). */
export const SITE_PORT = 4400;
export const CDN_PORT = 4401;
export const SITE = `http://localhost:${SITE_PORT}`;
export const CDN = `http://127.0.0.1:${CDN_PORT}`;
export const USERNAME = 'tester';
export const PASSWORD = 'regression-suite-password';
/** Written by global setup, read by the tests: the API token the extension uses. */
export const STATE_FILE = join(tmpdir(), 'snaffle-e2e-state.json');
