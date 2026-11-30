import { App as CapacitorApp } from '@capacitor/app';

/**
 * Where the privacy policy is published (docs/play/privacy-policy.md, served by GitHub Pages from the repository's
 * /docs folder). The same URL goes in the Play Console's "Privacy policy" field. The About screen also states the
 * essentials in plain text, so it never depends on this link being reachable.
 */
export const PRIVACY_POLICY_URL = 'https://bhagatshivam.github.io/Vach/play/privacy-policy';

export const APP_NAME = 'Vach';

/** The installed app's versionName (from the git tag, see scripts/release/version.mjs), or null where there is no native app (browser, tests). */
export async function getAppVersion(): Promise<string | null> {
  try {
    const info = await CapacitorApp.getInfo();
    return typeof info.version === 'string' && info.version ? info.version : null;
  } catch {
    return null;
  }
}
