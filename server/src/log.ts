import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';

// The server log: every line goes to the console (docker logs, the host's dashboard) and to
// DATA_DIR/logs/snaffle.log, so the history survives redeploys and the admin can read it on the
// Admin page. Rotates at about 1 MB, keeping 3 old files.
//
// Never log secrets (keys, passwords, tokens, setup codes) or anyone's clips: the file is kept on
// disk unencrypted. Things that must only reach the console (the setup code) use console.log.

const MAX_BYTES = 1024 * 1024;
const KEEP = 3;

export const logDir = () => path.join(config.dataDir, 'logs');
export const logPath = () => path.join(logDir(), 'snaffle.log');

export const VERSION: string = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();

let fileBroken = false;

function rotate(file: string) {
  for (let i = KEEP - 1; i >= 1; i--) {
    if (fs.existsSync(`${file}.${i}`)) fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
  }
  fs.renameSync(file, `${file}.1`);
}

function write(level: 'info' | 'warn' | 'error', text: string) {
  (level === 'info' ? console.log : level === 'warn' ? console.warn : console.error)(text);
  if (fileBroken) return;
  try {
    const file = logPath();
    fs.mkdirSync(logDir(), { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) rotate(file);
    const stamp = new Date().toISOString();
    const lines = text.split('\n').map((line) => `${stamp} ${level.toUpperCase().padEnd(5)} ${line}`);
    fs.appendFileSync(file, lines.join('\n') + '\n');
  } catch (err) {
    // A full or read-only disk shouldn't take the server down: carry on with the console only.
    fileBroken = true;
    console.error(`Can't write the log file (${(err as Error).message}); logging to the console only.`);
  }
}

export const log = {
  info: (text: string) => write('info', text),
  warn: (text: string) => write('warn', text),
  error: (text: string, err?: unknown) =>
    write('error', err === undefined ? text : `${text}\n${err instanceof Error ? (err.stack ?? err.message) : String(err)}`),
};

/** The end of the current log file, for the Admin page. */
export function logTail(lines = 200): string {
  try {
    const all = fs.readFileSync(logPath(), 'utf8').trimEnd().split('\n');
    return all.slice(-lines).join('\n');
  } catch {
    return '';
  }
}
