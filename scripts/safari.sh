#!/usr/bin/env bash
# Builds the Safari version of the extension and wraps it in a small Mac app, which is how
# Safari installs extensions. Runs on macOS with Xcode installed (not in the dev container).
#
#   scripts/safari.sh            build, convert, compile, and open the app
#   SKIP_WXT=1 scripts/safari.sh reuse extension/.output/safari-mv3 (e.g. built in CI)
#   NO_OPEN=1 scripts/safari.sh  don't open the app afterwards
#
# Signing (SNAFFLE_SIGN):
#   adhoc        (default) runs on this Mac only; Safari needs "Allow Unsigned Extensions"
#   development  your Apple Development certificate; needs SNAFFLE_TEAM_ID
#   developer-id your Developer ID Application certificate, ready to notarise (see
#                scripts/safari-dmg.sh); needs SNAFFLE_TEAM_ID
#
# Optional: SNAFFLE_BUNDLE_ID (default io.github.sevanko90.Snaffle; must end in .Snaffle, the app
# name, as the converter assumes). Forks distributing their own
# build should use their own reverse-DNS id.
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME="Snaffle"
BUNDLE_ID="${SNAFFLE_BUNDLE_ID:-io.github.sevanko90.Snaffle}"
SIGN="${SNAFFLE_SIGN:-adhoc}"
TEAM="${SNAFFLE_TEAM_ID:-}"
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' extension/package.json)"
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

case "$SIGN" in
  adhoc) SIGNING=(CODE_SIGN_IDENTITY=- DEVELOPMENT_TEAM=) ;;
  development) SIGNING=(CODE_SIGN_IDENTITY="Apple Development" DEVELOPMENT_TEAM="$TEAM") ;;
  # Notarisation needs the hardened runtime and a secure timestamp.
  developer-id) SIGNING=(CODE_SIGN_IDENTITY="Developer ID Application" DEVELOPMENT_TEAM="$TEAM"
    ENABLE_HARDENED_RUNTIME=YES OTHER_CODE_SIGN_FLAGS=--timestamp
    CODE_SIGN_ENTITLEMENTS="$PWD/scripts/safari.entitlements" CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO) ;;
  *) echo "Unknown SNAFFLE_SIGN=$SIGN (use adhoc, development or developer-id)."; exit 1 ;;
esac
if [ "$SIGN" != adhoc ] && [ -z "$TEAM" ]; then echo "SNAFFLE_SIGN=$SIGN needs SNAFFLE_TEAM_ID."; exit 1; fi

echo "==> Compiling $PROJECT ($SIGN signature, version $VERSION)"
xcodebuild -project "$PROJECT" -scheme "$APP_NAME" -configuration Release \
  -derivedDataPath "$OUT/build" CODE_SIGN_STYLE=Manual "${SIGNING[@]}" \
  MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$VERSION" \
  -quiet build

APP="$OUT/build/Build/Products/Release/$APP_NAME.app"
echo "==> Built $APP"

if [ -z "${NO_OPEN:-}" ]; then
  open "$APP"   # launching it once registers the extension with Safari
  cat <<'MSG'

Next, in Safari:
  1. Settings > Advanced: turn on "Show features for web developers".
  2. Develop menu > "Allow Unsigned Extensions" (ad-hoc builds only; Safari turns this off
     each time it quits).
  3. Settings > Extensions: tick Snaffle, then allow it on all websites (or per site).
MSG
fi
