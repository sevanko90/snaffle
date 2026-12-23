// Counts downloads for the README's badges: pulls of the server image, and extension files from
// GitHub releases. Run by .github/workflows/stats.yml weekly, and by build.yml just before it
// deletes old releases (GitHub forgets a deleted release's counts; the saved ones are kept).
//
// The numbers live on the "stats" branch, which only ever has one commit, replaced each time:
//   stats.json      every file's last count, and the totals by date
//   image.json, extension.json   what shields.io shows in the badges
// Totals never go down. Nothing is pushed if neither has changed.
//
//   node scripts/download-stats.mjs [--dry-run]     GITHUB_TOKEN is optional (a higher API limit)
import { execFileSync } from 'node:child_process';

const REPO = 'sevanko90/snaffle';
const IMAGE_PAGE = `https://github.com/${REPO}/pkgs/container/snaffle`;
const BRANCH = 'refs/heads/stats';
const dryRun = process.argv.includes('--dry-run');

const git = (args, input) => execFileSync('git', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] }).trim();

async function get(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'snaffle-stats', ...headers }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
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

// What's saved. If the branch is there but can't be read, stop: starting afresh would lose it.
const was = git(['ls-remote', 'origin', BRANCH]).split(/\s/)[0];
let saved = { image: 0, files: {}, history: [] };
if (was) {
  git(['fetch', '--quiet', '--depth=1', 'origin', was]);
  saved = JSON.parse(git(['show', `${was}:stats.json`]));
}
const total = (files) => Object.values(files).reduce((a, b) => a + b, 0);

const files = { ...saved.files };
for (const [name, n] of Object.entries(await extensionFiles())) files[name] = Math.max(n, files[name] ?? 0);

let image = saved.image;
try {
  image = Math.max(image, await imagePulls());
} catch (err) {
  // Save the rest, then fail the run so someone looks.
  console.log(`::error::${err.message}`);
  process.exitCode = 1;
}

const extension = total(files);
console.log(`Image pulls: ${saved.image} -> ${image}. Extension downloads: ${total(saved.files)} -> ${extension}.`);
if (was && image === saved.image && extension === total(saved.files)) {
  console.log('No change.');
} else {
  const date = new Date().toISOString().slice(0, 10);
  const history = [...saved.history.filter((h) => h.date !== date), { date, image, extension }];
  const badge = (label, n) => ({ schemaVersion: 1, label, message: n.toLocaleString('en-GB'), color: 'blue' });
  const out = {
    'extension.json': badge('extension downloads', extension),
    'image.json': badge('server image pulls', image),
    'stats.json': { image, files, history },
  };
  if (dryRun) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    const tree = Object.entries(out).map(([name, data]) => `100644 blob ${git(['hash-object', '-w', '--stdin'], JSON.stringify(data, null, 2) + '\n')}\t${name}\n`);
    // A commit with no parent, so the branch never gathers history. The lease refuses to replace
    // anything but what was read above (a release and the weekly run at the same moment).
    const commit = git(['commit-tree', git(['mktree'], tree.join('')), '-m', 'Download stats']);
    git(['push', '--quiet', `--force-with-lease=${BRANCH}:${was}`, 'origin', `${commit}:${BRANCH}`]);
    console.log('Saved.');
  }
}
