#!/usr/bin/env python3
"""Release policy for a built APK's merged manifest. Reads the output of
`aapt2 dump xmltree --file AndroidManifest.xml` and `aapt2 dump permissions`.

usage: manifest_policy.py <xmltree.txt> <permissions.txt> <package> <expected-debuggable: true|false>
"""
import re, sys
tree_file, perms_file, pkg, want_debuggable = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "true"
lines = open(tree_file).read().splitlines()

# aapt2 xmltree: "E: name (line=N)" opens an element, attributes are "A: name(0x...)=value" or "A: ns:name(...)".
def indent(l): return len(l) - len(l.lstrip())
elements = []  # (depth, tag, attrs)
for l in lines:
    s = l.strip()
    if s.startswith("E: "):
        elements.append([indent(l), s[3:].split(" ")[0], {}])
    elif s.startswith("A: ") and elements:
        m = re.match(r"A: (?:\S+:)?([A-Za-z_.]+)(?:\(0x[0-9a-f]+\))?=\"?([^\"]*)\"?", s)
        if m: elements[-1][2][m.group(1)] = re.sub(r"^\(type 0x[0-9a-f]+\)", "", m.group(2)).rstrip(")")
errors = []
app = next((e for e in elements if e[1] == "application"), None)
if app is None:
    errors.append("no <application> element found")
else:
    a = app[2]
    def flag(name, default): return a.get(name, default)
    truthy = lambda v: str(v).lower() in ("true", "0xffffffff", "-1")
    if truthy(flag("debuggable", "false")) != want_debuggable: errors.append(f"debuggable is {flag('debuggable','false')}, expected {want_debuggable}")
    if truthy(flag("testOnly", "false")): errors.append("testOnly is set")
    if truthy(flag("allowBackup", "true")): errors.append("allowBackup is not false")
    if truthy(flag("usesCleartextTraffic", "true")): errors.append("usesCleartextTraffic is not false")
    if "dataExtractionRules" not in a: errors.append("no dataExtractionRules")
    if "networkSecurityConfig" not in a: errors.append("no networkSecurityConfig")

COMPONENTS = ("activity", "activity-alias", "service", "receiver", "provider")
ALLOWED_EXPORTED = {"com.vach.reader.MainActivity", "androidx.profileinstaller.ProfileInstallReceiver"}
print("=== Components in the merged manifest ===")
for i, (depth, tag, attrs) in enumerate(elements):
    if tag not in COMPONENTS: continue
    name = attrs.get("name", "?")
    if name.startswith("."): name = pkg.replace(".debug", "").replace(".releasetest", "") + name
    filters = 0
    for d2, t2, _ in elements[i + 1:]:
        if d2 <= depth: break
        if t2 == "intent-filter": filters += 1
    exported = str(attrs.get("exported", "")).lower() in ("true", "0xffffffff", "-1")
    implicit = "exported" not in attrs and filters > 0
    print(f"{tag:9} {name}  exported={attrs.get('exported','(unset)')}  intent-filters={filters}  permission={attrs.get('permission','-')}")
    if (exported or implicit) and name not in ALLOWED_EXPORTED:
        errors.append(f"{tag} {name} is exported but not on the allow-list")
    if exported and name == "androidx.profileinstaller.ProfileInstallReceiver" and attrs.get("permission") != "android.permission.DUMP":
        errors.append("ProfileInstallReceiver is exported without the DUMP permission")

perms = [l.split("'")[1] for l in open(perms_file) if l.startswith("uses-permission") and "'" in l]
extra = [p for p in perms if not p.endswith(".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")]
print("=== Permissions used ===")
print("\n".join(perms) if perms else "(none)")
if extra: errors.append("unexpected permission(s): " + ", ".join(extra))

if errors:
    for e in errors: print(f"::error::{e}")
    sys.exit(1)
print("Confirmed: merged manifest follows the release policy")
