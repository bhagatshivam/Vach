// Static guards on .github/workflows/release.yml: the Play bundle job falls back to the ANDROID_* signing secrets, the
// release-key secrets are never printed, and the keystore is removed. (actionlint and a dummy-value run of the secret
// check cover the rest; the real proof is the tag run.)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const yml = readFileSync(join(__dirname, '../../.github/workflows/release.yml'), 'utf8');
const bundle = yml.slice(yml.indexOf('\n  bundle:\n'));
const apk = yml.slice(0, yml.indexOf('\n  publish:\n'));

describe('Play bundle job signing secrets', () => {
  it('exists, runs only on a version tag', () => {
    expect(bundle).toMatch(/if: github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  });

  it.each([
    ['KEYSTORE_BASE64', 'ANDROID_KEYSTORE_BASE64'],
    ['KEYSTORE_PASSWORD', 'ANDROID_KEYSTORE_PASSWORD'],
    ['KEY_ALIAS', 'ANDROID_KEY_ALIAS'],
    ['KEY_PASSWORD', 'ANDROID_KEY_PASSWORD'],
  ])('uses secrets.%s if set, otherwise secrets.%s', (primary, fallback) => {
    const expression = `\${{ secrets.${primary} || secrets.${fallback} }}`;
    // In the check step and in the step that uses it for the build or the decode.
    expect(bundle.split(expression).length - 1).toBeGreaterThanOrEqual(2);
    // The primary secret is never read on its own in the bundle job.
    const alone = new RegExp(`\\$\\{\\{ secrets\\.${primary} \\}\\}`);
    expect(bundle).not.toMatch(alone);
  });

  it('says which secret names were used and says plainly when no .aab was built', () => {
    expect(bundle).toContain('(fallback)');
    expect(bundle).toContain('NO .aab WAS BUILT');
  });

  it('never prints a secret value, never traces the shell, and removes the keystore', () => {
    for (const text of [bundle, apk]) {
      expect(text).not.toMatch(/set -x|set -o xtrace/);
      expect(text).not.toMatch(/echo[^\n]*\$\{?(KEYSTORE_B64|STORE_PASSWORD|KEY_PASSWORD|VACH_KEYSTORE_PASSWORD|VACH_KEY_PASSWORD)\b/);
    }
    expect(bundle).toMatch(/if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP\/vach-upload\.jks"/);
  });

  it('keeps passwords out of command-line arguments (environment variables only)', () => {
    expect(bundle).toMatch(/run: \.\/gradlew bundleRelease --no-daemon/);
    expect(bundle).not.toMatch(/-P(storePassword|keyPassword|android\.injected)/i);
  });

  it('shows the signer certificate so it can be compared with the published fingerprint', () => {
    expect(bundle).toContain('keytool -printcert -jarfile');
    expect(bundle).toContain('Signer certificate SHA-256');
  });
});
