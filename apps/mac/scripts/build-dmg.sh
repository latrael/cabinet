#!/usr/bin/env bash
# Builds Cabinet.app (Release) and packs it into build/Cabinet-<version>.dmg.
#
# Unsigned by default (ad-hoc signature, fine for this Mac). To sign for distribution:
#   SIGNING_IDENTITY="Developer ID Application: Name (TEAMID)" DEVELOPMENT_TEAM=TEAMID \
#     apps/mac/scripts/build-dmg.sh
# Optional: SIGNING_KEYCHAIN=/path/to/keychain (CI uses a temporary one).
set -euo pipefail

cd "$(dirname "$0")/.."
CONFIG="${CONFIG:-Release}"
BUILD_DIR="$PWD/build"
DERIVED="$BUILD_DIR/DerivedData"

sign_args=()
if [[ -n "${SIGNING_IDENTITY:-}" ]]; then
  flags="--timestamp"
  if [[ -n "${SIGNING_KEYCHAIN:-}" ]]; then flags="$flags --keychain $SIGNING_KEYCHAIN"; fi
  sign_args=(
    CODE_SIGN_STYLE=Manual
    "CODE_SIGN_IDENTITY=$SIGNING_IDENTITY"
    "DEVELOPMENT_TEAM=${DEVELOPMENT_TEAM:?set DEVELOPMENT_TEAM with SIGNING_IDENTITY}"
    "OTHER_CODE_SIGN_FLAGS=$flags"
  )
fi

xcodebuild \
  -project Cabinet.xcodeproj \
  -scheme Cabinet \
  -configuration "$CONFIG" \
  -derivedDataPath "$DERIVED" \
  -destination 'generic/platform=macOS' \
  ${sign_args[@]+"${sign_args[@]}"} \
  build

APP="$DERIVED/Build/Products/$CONFIG/Cabinet.app"
VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
DMG="$BUILD_DIR/Cabinet-$VERSION.dmg"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

rm -f "$DMG"
hdiutil create -volname "Cabinet" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$DMG" >/dev/null

if [[ -n "${SIGNING_IDENTITY:-}" ]]; then
  keychain_args=()
  if [[ -n "${SIGNING_KEYCHAIN:-}" ]]; then keychain_args=(--keychain "$SIGNING_KEYCHAIN"); fi
  codesign --force --timestamp ${keychain_args[@]+"${keychain_args[@]}"} --sign "$SIGNING_IDENTITY" "$DMG"
fi

echo "$DMG"
