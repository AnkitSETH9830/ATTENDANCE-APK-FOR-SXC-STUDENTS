#!/usr/bin/env bash
set -euo pipefail

BASE="$(cd "$(dirname "$0")" && pwd)"
cd "$BASE"

ANDROID_JAR="${ANDROID_JAR:-$BASE/sdk/android.jar}"
DX_JAR="${DX_JAR:-/data/user/0/ai.antigem/files/usr/tmp/dpt-shell/dpt/libs/dx.jar}"
ZIPALIGN_JAR="${ZIPALIGN_JAR:-/data/user/0/ai.antigem/files/usr/tmp/dpt-shell/dpt/libs/zipalign-java-1.0.0.jar}"
KEYSTORE="${KEYSTORE:-$BASE/release.jks}"

if [ ! -f "$ANDROID_JAR" ]; then
  echo "Missing android.jar at $ANDROID_JAR (set ANDROID_JAR=/path/to/android.jar)"
  exit 1
fi

rm -rf build && mkdir -p build/gen build/classes

aapt2 compile --dir res -o build/res.zip
aapt2 link --manifest AndroidManifest.xml -I "$ANDROID_JAR" -A assets --java build/gen -o build/unsigned.apk build/res.zip -0 .gz -0 .wasm

javac --release 8 -Xlint:-options -cp "$ANDROID_JAR" -d build/classes $(find src build/gen -name "*.java")

java -cp "$DX_JAR" com.android.dx.command.Main --dex --min-sdk-version=24 --output=build/classes.dex build/classes

python3 - << 'EOF'
import zipfile
with zipfile.ZipFile("build/unsigned.apk", "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write("build/classes.dex", "classes.dex")
EOF

java -jar "$ZIPALIGN_JAR" build/unsigned.apk build/aligned.apk

if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v -keystore "$KEYSTORE" -alias sxc_attendance \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass sxc_release_2026 -keypass sxc_release_2026 \
    -dname "CN=Ankit Seth, O=SXC Attendance, L=Kolkata, C=IN"
fi

apksigner sign --ks "$KEYSTORE" --ks-key-alias sxc_attendance \
  --ks-pass pass:sxc_release_2026 --key-pass pass:sxc_release_2026 \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out SXC-Attendance-v1.1.1.apk build/aligned.apk

apksigner verify --verbose SXC-Attendance-v1.1.1.apk
echo "Built $BASE/SXC-Attendance-v1.1.1.apk"
