#!/usr/bin/env bash
# Checks that the sources zip (what Firefox's reviewers build from) is complete: builds the Firefox
# extension from it in an empty folder, and compares that with the one already in extension/.output.
# Run inside the container, after `npm run zip:all -w extension`:  scripts/check-sources-zip.sh
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node -p "require('./extension/package.json').version")
out="$PWD/extension/.output"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

unzip -q "$out/snaffle-$version-sources.zip" -d "$tmp/source"
(cd "$tmp/source" && npm ci -w extension --no-audit --no-fund && npm run zip:firefox -w extension)
unzip -q "$out/snaffle-$version-firefox.zip" -d "$tmp/released"
unzip -q "$tmp/source/extension/.output/snaffle-$version-firefox.zip" -d "$tmp/rebuilt"
if ! diff -r "$tmp/released" "$tmp/rebuilt"; then
  echo "The extension built from the sources zip differs from the released one." >&2
  exit 1
fi
echo "The sources zip builds the same Firefox extension."
