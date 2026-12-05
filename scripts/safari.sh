#!/usr/bin/env bash
# Builds the Safari version of the extension and wraps it in a small Mac app, which is how
# Safari installs extensions. Runs on macOS with Xcode installed (not in the dev container).
#
#   scripts/safari.sh            build, convert, compile, and open the app
#   SKIP_WXT=1 scripts/safari.sh reuse extension/.output/safari-mv3 (e.g. built in CI)
#
# Optional: SNAFFLE_BUNDLE_ID (default local.snaffle.Snaffle). Use your own reverse-DNS id for
# App Store distribution.
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME="Snaffle"
BUNDLE_ID="${SNAFFLE_BUNDLE_ID:-local.snaffle.Snaffle}"
SRC="extension/.output/safari-mv3"
OUT="safari"

command -v xcrun >/dev/null || { echo "Xcode is required (install it from the App Store)."; exit 1; }

if [ -z "${SKIP_WXT:-}" ]; then
  echo "==> Building the Safari extension (in the dev container)"
  docker compose exec -T app npm run -s build:safari -w extension
fi
[ -f "$SRC/manifest.json" ] || { echo "No build at $SRC. Run without SKIP_WXT."; exit 1; }

echo "==> Converting to an Xcode project"
xcrun safari-web-extension-converter "$SRC" \
  --project-location "$OUT" --app-name "$APP_NAME" --bundle-identifier "$BUNDLE_ID" \
  --macos-only --swift --copy-resources --no-open --no-prompt --force >/dev/null

PROJECT="$(find "$OUT/$APP_NAME" -maxdepth 1 -name '*.xcodeproj' | head -1)"
echo "==> Compiling $PROJECT"
# Ad-hoc signature ("Sign to Run Locally"): fine for your own Mac with unsigned extensions
# allowed in Safari. App Store builds need a real signing identity.
xcodebuild -project "$PROJECT" -scheme "$APP_NAME" -configuration Release \
  -derivedDataPath "$OUT/build" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= \
  -quiet build

APP="$OUT/build/Build/Products/Release/$APP_NAME.app"
echo "==> Built $APP"

if [ -z "${NO_OPEN:-}" ]; then
  open "$APP"   # launching it once registers the extension with Safari
  cat <<'MSG'

Next, in Safari:
  1. Settings > Advanced: turn on "Show features for web developers".
  2. Develop menu > "Allow Unsigned Extensions" (Safari turns this off each time it quits).
  3. Settings > Extensions: tick Snaffle, then allow it on all websites (or per site).
MSG
fi
