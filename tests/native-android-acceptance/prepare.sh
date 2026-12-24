#!/usr/bin/env bash
set -euo pipefail
d="$RUNNER_TEMP/marmalade-acceptance"
mkdir -p "$d/assets" "$d/classes" "$d/dex"
tool=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
jar="$ANDROID_HOME/platforms/android-36/android.jar"
test -s "$jar"
# Synthetic moving visual test pattern only. No audio stream, no external media.
ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc2=size=1920x1080:rate=24 -t 12 \
 -an -c:v libx264 -preset ultrafast -b:v 1000k -maxrate 1200k -bufsize 2000k \
 -pix_fmt yuv420p -g 24 -movflags +faststart -threads 2 -y "$d/assets/silent-1080.mp4"
ffprobe -v error -show_streams -of json "$d/assets/silent-1080.mp4" | jq -e '.streams|length==1 and .[0].codec_type=="video" and .[0].width==1920 and .[0].height==1080'
javac -source 8 -target 8 -classpath "$jar" -d "$d/classes" tests/native-android-acceptance/Acceptance.java
(cd "$d/classes" && jar cf "$d/classes.jar" .)
"$tool/d8" --min-api 26 --lib "$jar" --output "$d/dex" "$d/classes.jar"
"$tool/aapt2" link -o "$d/raw.apk" --manifest tests/native-android-acceptance/AndroidManifest.xml -I "$jar" -A "$d/assets"
(cd "$d/dex" && zip -q "$d/raw.apk" classes.dex)
"$tool/zipalign" -f -p 4 "$d/raw.apk" "$d/aligned.apk"
"$tool/apksigner" sign --ks "$MARMALADE_KEYSTORE" --ks-key-alias "$MARMALADE_KEY_ALIAS" --ks-pass env:MARMALADE_STORE_PASSWORD --key-pass env:MARMALADE_KEY_PASSWORD --v2-signing-enabled true --v3-signing-enabled true --out "$d/fixture.apk" "$d/aligned.apk"
"$tool/apksigner" verify --print-certs "$d/fixture.apk" | grep -qi "certificate SHA-256 digest: $EXPECTED_CERT"
