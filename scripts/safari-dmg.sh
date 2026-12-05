#!/usr/bin/env bash
# Packs the Safari app built by scripts/safari.sh into a disk image, signs it, and (with Apple
# credentials) notarises it and staples the ticket, so it opens on any Mac, even offline.
#
#   scripts/safari-dmg.sh OUTPUT.dmg
#
# Signing the disk image needs SNAFFLE_TEAM_ID and a "Developer ID Application" certificate in
# the keychain (build the app with SNAFFLE_SIGN=developer-id first). Notarising also needs an App
# Store Connect API key: NOTARY_KEY_PATH (the .p8 file), NOTARY_KEY_ID and NOTARY_ISSUER_ID.
# Without them the disk image is left unsigned / un-notarised, with a warning.
set -euo pipefail
cd "$(dirname "$0")/.."

DMG="${1:?usage: scripts/safari-dmg.sh OUTPUT.dmg}"
APP="safari/build/Build/Products/Release/Snaffle.app"
[ -d "$APP" ] || { echo "No app at $APP. Run scripts/safari.sh first."; exit 1; }

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
ditto "$APP" "$STAGE/Snaffle.app"
ln -s /Applications "$STAGE/Applications"   # drag-to-install

echo "==> Creating $DMG"
rm -f "$DMG"
hdiutil create -quiet -volname Snaffle -srcfolder "$STAGE" -fs HFS+ -format UDZO "$DMG"

if [ -z "${SNAFFLE_TEAM_ID:-}" ]; then
  echo "WARNING: SNAFFLE_TEAM_ID not set: the disk image is not signed or notarised."
  exit 0
fi
echo "==> Signing the disk image"
codesign --sign "Developer ID Application" --timestamp "$DMG"

if [ -z "${NOTARY_KEY_PATH:-}" ] || [ -z "${NOTARY_KEY_ID:-}" ] || [ -z "${NOTARY_ISSUER_ID:-}" ]; then
  echo "WARNING: notary credentials not set: the disk image is signed but not notarised."
  exit 0
fi
echo "==> Notarising (usually a few minutes)"
xcrun notarytool submit "$DMG" --key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" \
  --issuer "$NOTARY_ISSUER_ID" --wait --timeout 30m
xcrun stapler staple "$DMG"
spctl --assess --type open --context context:primary-signature --verbose "$DMG"
echo "==> Done: $DMG (signed, notarised, stapled)"
