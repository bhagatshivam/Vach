#!/usr/bin/env bash
# Proves, in a built (minified) APK, that everything the JavaScript bridge reaches by NAME survived R8:
#   - every Capacitor plugin class listed in assets/capacitor.plugins.json (loaded by class name at start-up)
#   - our own plugin classes and every @PluginMethod / @ActivityCallback in the Kotlin source (derived from the
#     source, so a new bridge method is checked automatically)
#   - that the build really was minified (an R8 mapping file exists and is not empty)
#
# Usage: verify-r8-keeps.sh <apk> <mapping.txt>
set -euo pipefail

APK="$1"
MAPPING="$2"
KOTLIN_DIR="android/app/src/main/java/com/vach/reader"

SDK_ROOT="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
DEXDUMP=$(find "$SDK_ROOT/build-tools" -name dexdump -type f | sort -V | tail -1)
if [ -z "$DEXDUMP" ]; then
  echo "::error::Could not locate dexdump under $SDK_ROOT/build-tools"
  exit 1
fi

fail=0
if [ ! -s "$MAPPING" ]; then
  echo "::error::No R8 mapping file at $MAPPING - the build was not minified"
  fail=1
else
  echo "R8 mapping: $(wc -l < "$MAPPING") lines ($MAPPING)"
fi

work=$(mktemp -d)
unzip -q "$APK" 'classes*.dex' 'assets/capacitor.plugins.json' -d "$work"

# One line per class/member in every dex: "<class descriptor> <member name>" (class alone: "<descriptor> -").
: > "$work/symbols.txt"
for dex in "$work"/classes*.dex; do
  "$DEXDUMP" "$dex" | awk '
    /Class descriptor/ { match($0, /\x27[^\x27]*\x27/); cls = substr($0, RSTART + 1, RLENGTH - 2); print cls " -"; next }
    /^ +name +: / { match($0, /\x27[^\x27]*\x27/); print cls " " substr($0, RSTART + 1, RLENGTH - 2) }
  ' >> "$work/symbols.txt"
done
echo "Dex symbols read: $(wc -l < "$work/symbols.txt")"

has_class() { grep -qxF "L${1//./\/};  -" "$work/symbols.txt" || grep -qxF "L${1//./\/}; -" "$work/symbols.txt"; }
has_member() { grep -qxF "L${1//./\/}; $2" "$work/symbols.txt"; }

# 1. Plugins the bridge loads by class name.
echo "=== Plugin classes named in capacitor.plugins.json ==="
classpaths=$(grep -o '"classpath"[[:space:]]*:[[:space:]]*"[^"]*"' "$work/assets/capacitor.plugins.json" | sed -E 's/.*"([^"]*)"$/\1/' || true)
if [ -z "$classpaths" ]; then
  echo "::error::capacitor.plugins.json lists no plugins"
  fail=1
fi
for cp in $classpaths; do
  if has_class "$cp"; then echo "ok   $cp"; else echo "::error::Plugin class $cp is missing (renamed or removed by R8)"; fail=1; fi
done

# 2. Our plugins and their bridge methods, from the Kotlin source.
echo "=== Our plugins and bridge methods (from $KOTLIN_DIR) ==="
for kt in "$KOTLIN_DIR"/*Plugin.kt; do
  cls=$(sed -nE 's/^class[[:space:]]+([A-Za-z0-9_]+)[[:space:]]*:[[:space:]]*Plugin\(\).*/\1/p' "$kt")
  [ -n "$cls" ] || continue
  fq="com.vach.reader.$cls"
  if has_class "$fq"; then echo "ok   class $fq"; else echo "::error::$fq is missing from the minified build"; fail=1; continue; fi
  # The line after @PluginMethod / @ActivityCallback holds the function.
  methods=$(awk '/@PluginMethod|@ActivityCallback/ { want = 1; next } want && /fun[[:space:]]+[A-Za-z0-9_]+/ { match($0, /fun[[:space:]]+[A-Za-z0-9_]+/); s = substr($0, RSTART, RLENGTH); sub(/fun[[:space:]]+/, "", s); print s; want = 0 }' "$kt")
  [ -n "$methods" ] || { echo "::error::Found no @PluginMethod in $kt"; fail=1; }
  for m in $methods; do
    if has_member "$fq" "$m"; then echo "ok   $cls.$m"; else echo "::error::$cls.$m is missing or renamed - JavaScript calls it by this name"; fail=1; fi
  done
done

if [ "$fail" -ne 0 ]; then exit 1; fi
echo "Confirmed: the build is minified and every plugin class and bridge method name survived R8"
