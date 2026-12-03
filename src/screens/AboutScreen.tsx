import { useEffect, useState, type CSSProperties } from 'react';
import { APP_NAME, PRIVACY_POLICY_URL, getAppVersion } from '../lib/appInfo';
import { DEFAULT_READER_SETTINGS, THEME_COLORS, getReaderSettings, type ReaderSettings } from '../lib/readerSettings';
import { useSystemTheme } from '../lib/systemTheme';
import licenses from '../generated/thirdPartyLicenses.json';

interface AboutScreenProps {
  onBack: () => void;
}

interface LicenseEntry {
  name: string;
  version: string;
  license: string;
  group: 'app' | 'font' | 'android';
}

const GROUPS: { id: LicenseEntry['group']; title: string }[] = [
  { id: 'app', title: 'App libraries' },
  { id: 'font', title: 'Reading fonts' },
  { id: 'android', title: 'Android libraries' },
];

/** The full licence texts are large (about 120 KB), so they are fetched from their own chunk only when asked for. */
async function loadLicenseTexts(): Promise<string> {
  const module = await import('../../THIRD_PARTY_NOTICES.txt?raw');
  return module.default;
}

export default function AboutScreen({ onBack }: AboutScreenProps) {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_READER_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [textFailed, setTextFailed] = useState(false);

  useEffect(() => {
    getReaderSettings().then((loaded) => {
      setSettings(loaded);
      setSettingsLoaded(true);
    });
    getAppVersion().then(setVersion);
  }, []);

  useEffect(() => {
    if (!textOpen || text !== null) return;
    let cancelled = false;
    loadLicenseTexts().then(
      (loaded) => {
        if (!cancelled) setText(loaded);
      },
      () => {
        if (!cancelled) setTextFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [textOpen, text]);

  const themeColors = settings.theme === 'custom' ? { background: settings.customBackground, text: settings.customText } : THEME_COLORS[settings.theme];
  const rootStyle: CSSProperties = { background: themeColors.background, color: themeColors.text };
  useSystemTheme(themeColors.background, themeColors.text, settingsLoaded);

  const entries = licenses as LicenseEntry[];

  return (
    <div className="library about" style={rootStyle} data-testid="about-screen">
      <div className="library-column">
        <header className="app-header about-header">
          <button className="icon-btn" onClick={onBack} aria-label="Back to library">
            &#8249;
          </button>
          <h1 className="about-title">About {APP_NAME}</h1>
        </header>

        <section className="about-section" aria-labelledby="about-app-heading">
          <h2 id="about-app-heading" className="about-heading">
            {APP_NAME}
          </h2>
          <p className="about-line" data-testid="about-version">
            Version {version ?? 'unknown'}
          </p>
          <p className="about-line">A reader for EPUB, PDF and Word (.docx) files on your phone.</p>
          <p className="about-line about-strong">Works fully offline. Collects nothing.</p>
        </section>

        <section className="about-section" aria-labelledby="about-privacy-heading">
          <h2 id="about-privacy-heading" className="about-heading">
            Privacy
          </h2>
          <ul className="about-list">
            <li>No account, no ads, no analytics, no tracking.</li>
            <li>The app asks Android for no permissions at all, not even internet access, so it cannot send anything anywhere.</li>
            <li>It reads only the files and folders you choose.</li>
            <li>Your reading positions, display settings and the list of folders you added stay on this phone. They are not included in Android backups.</li>
          </ul>
          <a className="about-link" href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
            Read the full privacy policy online
          </a>
        </section>

        <section className="about-section" aria-labelledby="about-licences-heading">
          <h2 id="about-licences-heading" className="about-heading">
            Third-party licences
          </h2>
          <p className="about-line">Vach includes third-party libraries. Their licence notices are listed here and work offline.</p>
          <button className="about-btn" aria-expanded={listOpen} aria-controls="about-licence-list" onClick={() => setListOpen((open) => !open)}>
            {listOpen ? 'Hide' : 'Show'} the {entries.length} components
          </button>
          {listOpen && (
            <div id="about-licence-list" data-testid="licence-list">
              {GROUPS.map(({ id, title }) => {
                const inGroup = entries.filter((e) => e.group === id);
                if (inGroup.length === 0) return null;
                return (
                  <div key={id}>
                    <h3 className="about-subheading">{title}</h3>
                    <ul className="about-licences">
                      {inGroup.map((e) => (
                        <li key={`${e.name}@${e.version}`}>
                          <span className="licence-name">{e.name}</span> <span className="licence-version">{e.version}</span>
                          <span className="licence-id">{e.license}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              <button className="about-btn" aria-expanded={textOpen} aria-controls="about-licence-text" onClick={() => setTextOpen((open) => !open)}>
                {textOpen ? 'Hide' : 'Show'} the full licence texts
              </button>
              {textOpen && (
                <div id="about-licence-text">
                  {text !== null ? (
                    <pre className="licence-text" tabIndex={0} aria-label="Full licence texts" data-testid="licence-text">
                      {text}
                    </pre>
                  ) : textFailed ? (
                    <p className="error" role="alert">
                      The licence texts could not be loaded.
                    </p>
                  ) : (
                    <p className="about-line" role="status">
                      Loading the licence texts...
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
