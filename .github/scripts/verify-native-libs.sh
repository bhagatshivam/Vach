#!/usr/bin/env bash
# Lists every native library (.so) in an APK and checks the 16 KB page-size rule Google Play enforces for apps
# targeting Android 15+: each library's LOAD segments must be aligned to at least 16 KB and (for an APK) its
# zip entry must be 16 KB aligned. Our app has no native code of its own; this catches a dependency adding some.
#
# Usage: verify-native-libs.sh <apk>
set -euo pipefail
APK="$1"
echo "=== Native libraries in $APK ==="
libs=$(unzip -Z1 "$APK" | grep -E '\.so$' || true)
if [ -z "$libs" ]; then
  echo "None: the app ships no native code, so the 16 KB page-size requirement is met trivially."
  exit 0
fi
echo "$libs"

SDK_ROOT="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
ZIPALIGN=$(find "$SDK_ROOT/build-tools" -name zipalign -type f | sort -V | tail -1)
fail=0
if [ -n "$ZIPALIGN" ] && "$ZIPALIGN" 2>&1 | grep -q -- '-P'; then
  if ! "$ZIPALIGN" -c -P 16 -v 4 "$APK" | tail -3; then
    echo "::error::A native library is not 16 KB aligned inside the APK"
    fail=1
  fi
else
  echo "::warning::This zipalign has no -P (page size) option; zip alignment not checked"
fi
work=$(mktemp -d)
unzip -q "$APK" '*.so' -d "$work"
while IFS= read -r so; do
  # Each LOAD segment's p_align must be 0x4000 (16 KB) or larger.
  bad=$(readelf -lW "$work/$so" | awk '$1 == "LOAD" { if (strtonum($NF) < 16384) print $NF }' || true)
  if [ -n "$bad" ]; then echo "::error::$so has LOAD segments aligned below 16 KB ($bad)"; fail=1; else echo "ok   $so ELF segments aligned to >= 16 KB"; fi
done <<<"$libs"
exit $fail
