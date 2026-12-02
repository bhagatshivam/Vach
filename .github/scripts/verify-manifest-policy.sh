#!/usr/bin/env bash
# Checks the MERGED manifest of a built APK (ours plus every library's) against the release policy:
#   - no component is exported except the launcher activity (and the one androidx.profileinstaller receiver, which
#     is protected by the system's DUMP permission and exists only if a dependency pulls it in)
#   - not debuggable, not testOnly, backup off, no cleartext traffic, a data-extraction-rules file is set
#   - no permission at all beyond the ones androidx adds for itself (<package>.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION)
#
# Usage: verify-manifest-policy.sh <apk> <package> [expected-debuggable: false|true]
set -euo pipefail
APK="$1"
PKG="$2"
DEBUGGABLE="${3:-false}"

SDK_ROOT="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
AAPT2=$(find "$SDK_ROOT/build-tools" -name aapt2 -type f | sort -V | tail -1)
[ -n "$AAPT2" ] || { echo "::error::Could not locate aapt2"; exit 1; }

"$AAPT2" dump xmltree --file AndroidManifest.xml "$APK" > /tmp/manifest-tree.txt
"$AAPT2" dump permissions "$APK" > /tmp/manifest-permissions.txt

python3 .github/scripts/manifest_policy.py /tmp/manifest-tree.txt /tmp/manifest-permissions.txt "$PKG" "$DEBUGGABLE"
