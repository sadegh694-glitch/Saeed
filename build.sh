#!/usr/bin/env bash
set -euo pipefail

# Set these to installed Android build tools, the SDK android.jar, and the existing release signer.
: "${ANDROID_BUILD_TOOLS:?Set the absolute path to Android build-tools}"
: "${ANDROID_PLATFORM_JAR:?Set the absolute path to android.jar}"
: "${NEOWAVE_KEYSTORE:?Set the absolute path to the existing keystore}"
: "${NEOWAVE_PASSWORD_FILE:?Set the absolute path to the signing password file}"

cd "$(dirname "$0")"
output="${1:-$PWD/../NeoWave_Mobile_2_1.apk}"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
mkdir -p "$build/classes" "$build/dex"

mapfile -t sources < <(find app/src -name '*.java' -type f | sort)
if [[ -n "${ECJ_JAR:-}" ]]; then
    java -jar "$ECJ_JAR" -source 8 -target 8 -proc:none -classpath "$ANDROID_PLATFORM_JAR" \
        -d "$build/classes" "${sources[@]}"
else
    javac --release 8 -classpath "$ANDROID_PLATFORM_JAR" -d "$build/classes" "${sources[@]}"
fi

(cd "$build/classes" && zip -qr "$build/classes.jar" .)
"$ANDROID_BUILD_TOOLS/d8" --min-api 26 --lib "$ANDROID_PLATFORM_JAR" \
    --output "$build/dex" "$build/classes.jar"
"$ANDROID_BUILD_TOOLS/aapt2" link -I "$ANDROID_PLATFORM_JAR" --manifest app/AndroidManifest.xml \
    -A app/assets -o "$build/base.apk"
(cd "$build/dex" && zip -q "$build/base.apk" classes.dex)
"$ANDROID_BUILD_TOOLS/zipalign" -f 4 "$build/base.apk" "$build/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$NEOWAVE_KEYSTORE" --ks-key-alias neowave \
    --ks-pass "file:$NEOWAVE_PASSWORD_FILE" --v4-signing-enabled false \
    --out "$output" "$build/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" verify --print-certs "$output"
