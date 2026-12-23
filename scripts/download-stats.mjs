// Counts downloads for the README's badges: pulls of the server image, and extension files from
// GitHub releases. Run by .github/workflows/pages.yml, which publishes the numbers with the website:
//   downloads/stats.json      every file's last count, and the totals by date
//   downloads/image.json, downloads/extension.json   what shields.io shows in the badges
//
// GitHub forgets a deleted release's counts (old extension releases are deleted), so each run
// starts from the published stats.json and only ever raises its numbers. If that can't be read it
// fails, and the website stays as it was; if it isn't there (404), it starts from
// download-stats-start.json.
//
//   node scripts/download-stats.mjs     GITHUB_TOKEN is optional (a higher API limit)
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const REPO = 'sevanko90/snaffle';
const IMAGE_PAGE = `https://github.com/${REPO}/pkgs/container/snaffle`;
const PUBLISHED = process.env.STATS_URL ?? 'https://sevanko90.github.io/snaffle/downloads/stats.json';
const OUT = new URL('../site/downloads/', import.meta.url);

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'snaffle-stats', ...headers }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw Object.assign(new Error(`${url} answered ${res.status}`), { status: res.status });
  return res;
}

/** The numbers so far. The query avoids a cached copy. */
async function published() {
  try {
    return await (await get(`${PUBLISHED}?t=${Date.now()}`)).json();
  } catch (err) {
    if (err.status !== 404) throw err;
    console.log('::warning::No published download counts: starting from download-stats-start.json.');
    return JSON.parse(readFileSync(new URL('download-stats-start.json', import.meta.url), 'utf8'));
  }
}

/** Downloads of each extension file in the releases there are now (not the source zips). */
async function extensionFiles() {
  const token = process.env.GITHUB_TOKEN;
  const files = {};
  for (let page = 1; ; page++) {
    const url = `https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`;
    const releases = await (await get(url, token ? { Authorization: `Bearer ${token}` } : {})).json();
    for (const r of releases.filter((x) => x.tag_name.startsWith('extension-v'))) {
      for (const a of r.assets) if (!a.name.endsWith('-sources.zip')) files[`${r.tag_name}/${a.name}`] = a.download_count;
    }
    if (releases.length < 100) return files;
  }
}

/** Pulls of the server image. GitHub has no API for this, so it's read from the package's page. */
async function imagePulls() {
  const html = await (await get(IMAGE_PAGE)).text();
  const n = /Total downloads<\/span>\s*<h3 title="([\d,]+)"/.exec(html)?.[1];
  if (!n) throw new Error(`No "Total downloads" on ${IMAGE_PAGE}: has the page changed?`);
  return Number(n.replaceAll(',', ''));
}

const saved = await published();
const files = { ...saved.files };
for (const [name, n] of Object.entries(await extensionFiles())) files[name] = Math.max(n, files[name] ?? 0);
const extension = Object.values(files).reduce((a, b) => a + b, 0);

let image = saved.image;
try {
  image = Math.max(image, await imagePulls());
} catch (err) {
  // The website is still published, with the last number; the workflow fails at the end.
  console.log(`::error::${err.message}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'image_failed=true\n');
}

// By date, only when a total changed.
const last = saved.history.at(-1);
const history = [...saved.history];
if (last?.image !== image || last?.extension !== extension) {
  const date = new Date().toISOString().slice(0, 10);
  if (last?.date === date) history.pop();
  history.push({ date, image, extension });
}

const badge = (label, n) => ({ schemaVersion: 1, label, message: n.toLocaleString('en-GB'), color: 'blue' });
mkdirSync(OUT, { recursive: true });
for (const [name, data] of Object.entries({
  'stats.json': { image, files, history },
  'image.json': badge('server image pulls', image),
  'extension.json': badge('extension downloads', extension),
})) writeFileSync(new URL(name, OUT), JSON.stringify(data, null, 2) + '\n');
console.log(`Server image pulls: ${image}. Extension downloads: ${extension}.`);
