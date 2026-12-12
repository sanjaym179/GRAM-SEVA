#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
DOWNLOADS_DIR="$ROOT_DIR/downloads"
TARGET_APK="$DOWNLOADS_DIR/gram-seva.apk"
APP_URL="${GRAM_SEVA_APP_URL:-${APP_URL:-https://ais-pre-6itse2nbwhmhtjkwvve7u7-350251390578.asia-southeast1.run.app}}"

if ! command -v java >/dev/null 2>&1; then
  echo "Error: Java JDK 17+ is required to build the Android release APK." >&2
  exit 1
fi

if [ ! -f "$ANDROID_DIR/keystore.properties" ] && [ -z "${ANDROID_KEYSTORE_PATH:-}" ]; then
  echo "Error: Release signing config missing." >&2
  echo "Create android/keystore.properties (from android/keystore.properties.example) or set ANDROID_KEYSTORE_PATH, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD." >&2
  exit 1
fi

mkdir -p "$DOWNLOADS_DIR"

pushd "$ANDROID_DIR" >/dev/null
if [ -x "./gradlew" ]; then
  GRADLE_CMD="./gradlew"
elif command -v gradle >/dev/null 2>&1; then
  GRADLE_CMD="gradle"
else
  echo "Error: Neither android/gradlew nor system gradle found." >&2
  exit 1
fi

"$GRADLE_CMD" assembleRelease -PGRAM_SEVA_APP_URL="$APP_URL"
popd >/dev/null

RELEASE_APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
if [ ! -f "$RELEASE_APK" ]; then
  echo "Error: Signed release APK was not generated at $RELEASE_APK (check keystore.properties)." >&2
  exit 1
fi

cp "$RELEASE_APK" "$TARGET_APK"
echo "Signed release APK copied to: $TARGET_APK"
ls -lh "$TARGET_APK"
