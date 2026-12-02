// The release build is minified (R8). These checks run in every Vitest run (no Android SDK needed) and catch the
// cheap mistakes before a phone does: a plugin or bridge method that the keep rules do not name, or a JS call to a
// native method that does not exist. The real proof - that the names survive in the built APK - is
// .github/scripts/verify-r8-keeps.sh, which CI runs against the minified release-test APK.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const KOTLIN = 'android/app/src/main/java/com/vach/reader';
const rules = read('android/app/proguard-rules.pro');

function pluginsInKotlin(file: string) {
  const src = read(`${KOTLIN}/${file}`);
  const name = /@CapacitorPlugin\(name\s*=\s*"([^"]+)"\)/.exec(src)?.[1];
  const cls = /^class\s+(\w+)\s*:\s*Plugin\(\)/m.exec(src)?.[1];
  const methods = [...src.matchAll(/@PluginMethod\s+fun\s+(\w+)\s*\(/g)].map((m) => m[1]);
  const callbacks = [...src.matchAll(/@ActivityCallback\s+(?:private\s+)?fun\s+(\w+)\s*\(/g)].map((m) => m[1]);
  return { name, cls, methods, callbacks, src };
}

const LIBRARY = pluginsInKotlin('LibraryFolderPlugin.kt');
const THEME = pluginsInKotlin('SystemThemePlugin.kt');

describe('native plugins and the R8 keep rules', () => {
  it('finds both plugins and their bridge methods in the Kotlin source', () => {
    expect(LIBRARY.name).toBe('LibraryFolder');
    expect(LIBRARY.methods.sort()).toEqual(['getSize', 'hasPersistedPermission', 'pickFiles', 'pickFolder', 'readChunk', 'scanFolder', 'statFile']);
    expect(THEME.name).toBe('SystemTheme');
    expect(THEME.methods).toEqual(['apply']);
  });

  it('keeps every annotated plugin class, constructor, bridge method and activity callback', () => {
    // A rule that keeps @CapacitorPlugin classes in our package, with their constructor and annotated members.
    expect(rules).toMatch(/-keep\s+@com\.getcapacitor\.annotation\.CapacitorPlugin\s+class\s+com\.vach\.reader\.\*\s*\{/);
    expect(rules).toMatch(/<init>\(\);/);
    expect(rules).toMatch(/@com\.getcapacitor\.PluginMethod\s+<methods>;/);
    expect(rules).toMatch(/@com\.getcapacitor\.annotation\.ActivityCallback\s+<methods>;/);
    // The reflective lookups read annotations, so the attribute must be kept.
    expect(rules).toMatch(/-keepattributes[^\n]*\*Annotation\*/);
  });

  it('every plugin class is in package com.vach.reader (the package the rules name)', () => {
    expect(LIBRARY.src).toMatch(/^package com\.vach\.reader$/m);
    expect(THEME.src).toMatch(/^package com\.vach\.reader$/m);
  });

  it('every activity callback named in a startActivityForResult call exists and is annotated', () => {
    const named = [...LIBRARY.src.matchAll(/startActivityForResult\(call,\s*intent,\s*"(\w+)"\)/g)].map((m) => m[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const n of named) expect(LIBRARY.callbacks, `callback ${n}`).toContain(n);
  });

  it('every method the JavaScript bridge calls exists natively', () => {
    const js = read('src/lib/libraryFolder.ts') + read('src/lib/fileBridge.ts');
    const called = new Set([...js.matchAll(/LibraryFolder\.(\w+)\(/g)].map((m) => m[1]));
    expect(called.size).toBeGreaterThan(0);
    for (const m of called) expect(LIBRARY.methods, `LibraryFolder.${m}`).toContain(m);
    const theme = read('src/lib/systemTheme.ts');
    for (const m of new Set([...theme.matchAll(/SystemTheme\.(\w+)\(/g)].map((x) => x[1]))) expect(THEME.methods, `SystemTheme.${m}`).toContain(m);
  });

  it('registers both plugins in MainActivity before super.onCreate', () => {
    const main = read(`${KOTLIN}/MainActivity.java`);
    expect(main.indexOf('registerPlugin(LibraryFolderPlugin.class)')).toBeGreaterThan(-1);
    expect(main.indexOf('registerPlugin(SystemThemePlugin.class)')).toBeGreaterThan(-1);
    expect(main.indexOf('registerPlugin(LibraryFolderPlugin.class)')).toBeLessThan(main.indexOf('super.onCreate(savedInstanceState)'));
  });
});

describe('release build configuration', () => {
  const gradle = read('android/app/build.gradle');
  it('minifies the release build and does not shrink resources', () => {
    const release = /\n {8}release\s*\{[\s\S]*?\n {8}\}/.exec(gradle)?.[0] ?? '';
    expect(release).toMatch(/minifyEnabled true/);
    expect(release).toMatch(/shrinkResources false/);
    expect(release).toMatch(/proguard-rules\.pro/);
  });
  it('has a debug-signed releaseTest type that is minified like release and has its own package name', () => {
    const block = /\n {8}releaseTest\s*\{[\s\S]*?\n {8}\}/.exec(gradle)?.[0] ?? '';
    expect(block).toMatch(/initWith release/);
    expect(block).toMatch(/signingConfig signingConfigs\.debug/);
    expect(block).toMatch(/applicationIdSuffix "\.releasetest"/);
    expect(block).not.toMatch(/debuggable true/);
  });
  it('reads the keystore only from the environment and never names a file or password', () => {
    expect(gradle).toMatch(/System\.getenv\('VACH_KEYSTORE_FILE'\)/);
    expect(gradle).not.toMatch(/storePassword\s+['"]/);
    expect(gradle).not.toMatch(/keyPassword\s+['"]/);
  });
  it('takes versionName and versionCode from the environment set by CI', () => {
    expect(gradle).toMatch(/System\.getenv\('VACH_VERSION_NAME'\)/);
    expect(gradle).toMatch(/System\.getenv\('VACH_VERSION_CODE'\)/);
  });
});

describe('manifest policy', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const strip = manifest.replace(/<!--[\s\S]*?-->/g, '');
  it('does not request INTERNET (or any other permission)', () => {
    expect(strip).not.toMatch(/<uses-permission/);
  });
  it('turns backup off and says so for Android 12+ too', () => {
    expect(strip).toMatch(/android:allowBackup="false"/);
    expect(strip).toMatch(/android:dataExtractionRules="@xml\/data_extraction_rules"/);
    const rulesXml = read('android/app/src/main/res/xml/data_extraction_rules.xml').replace(/<!--[\s\S]*?-->/g, '');
    for (const section of ['cloud-backup', 'device-transfer']) {
      const body = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`).exec(rulesXml)?.[1] ?? '';
      expect(body, section).toMatch(/<exclude domain="sharedpref"/);
      expect(body, section).not.toMatch(/<include/);
    }
  });
  it('forbids cleartext traffic', () => {
    expect(strip).toMatch(/android:usesCleartextTraffic="false"/);
    expect(read('android/app/src/main/res/xml/network_security_config.xml')).toMatch(/cleartextTrafficPermitted="false"/);
  });
  it('exports only the launcher activity', () => {
    const exported = [...strip.matchAll(/android:exported="(\w+)"/g)].map((m) => m[1]);
    expect(exported.filter((e) => e === 'true')).toHaveLength(1);
    expect(strip).toMatch(/<activity[^>]*android:exported="true"/);
    expect(strip).toMatch(/<provider[^>]*android:exported="false"/);
  });
  it('registers no intent filter besides MAIN/LAUNCHER (no file-open or link handlers)', () => {
    const filters = [...strip.matchAll(/<intent-filter>([\s\S]*?)<\/intent-filter>/g)];
    expect(filters).toHaveLength(1);
    expect(filters[0][1]).toMatch(/android\.intent\.action\.MAIN/);
    expect(filters[0][1]).not.toMatch(/VIEW|SEND|BROWSABLE|<data/);
  });
  it('the FileProvider can only share this app\'s own folders, never the shared storage root', () => {
    const paths = read('android/app/src/main/res/xml/file_paths.xml').replace(/<!--[\s\S]*?-->/g, '');
    expect(paths).not.toMatch(/<external-path/);
    expect(paths).not.toMatch(/<root-path/);
    expect(paths).toMatch(/<external-files-path/);
    expect(paths).toMatch(/<cache-path/);
  });
  it('has adaptive icon layers including a monochrome one', () => {
    const icon = read('android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml');
    for (const layer of ['background', 'foreground', 'monochrome']) expect(icon).toContain(`<${layer} `);
  });
});

// The merged-manifest policy CI applies to the built APK (.github/scripts/manifest_policy.py), run here on
// hand-written aapt2 output so the checker itself is tested without an Android SDK.
describe('manifest policy checker', () => {
  const run = (tree: string, perms: string, debuggable = 'false') => {
    const r = spawnSync('python3', [join(root, '.github/scripts/manifest_policy.py'), join(__dirname, 'fixtures', tree), join(__dirname, 'fixtures', perms), 'com.vach.reader', debuggable], { encoding: 'utf8' });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  it('accepts the expected merged manifest', () => {
    const r = run('manifest-good.txt', 'permissions-good.txt');
    expect(r.out).toContain('Confirmed');
    expect(r.status).toBe(0);
  });
  it('rejects an unexpected exported component', () => {
    const r = run('manifest-exported-service.txt', 'permissions-good.txt');
    expect(r.status).toBe(1);
    expect(r.out).toContain('com.example.Surprise');
  });
  it('rejects cleartext traffic, backup, INTERNET, and a wrong debuggable flag', () => {
    expect(run('manifest-cleartext.txt', 'permissions-good.txt').out).toContain('usesCleartextTraffic');
    expect(run('manifest-backup-on.txt', 'permissions-good.txt').out).toContain('allowBackup');
    expect(run('manifest-good.txt', 'permissions-internet.txt').out).toContain('android.permission.INTERNET');
    expect(run('manifest-good.txt', 'permissions-good.txt', 'true').status).toBe(1);
  });
});
