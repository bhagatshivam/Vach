import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';

const prefs = vi.hoisted(() => ({ settings: null as string | null, version: '1.4.2' as string | null }));

vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ apply: async () => {} }) }));
vi.mock('@capacitor/app', () => ({
  App: {
    getInfo: vi.fn(async () => {
      if (prefs.version === null) throw new Error('not implemented on web');
      return { name: 'Vach', id: 'com.vach.reader', build: '1040299', version: prefs.version };
    }),
  },
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: key === 'reader_settings' ? prefs.settings : null })),
    set: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  },
}));
vi.mock('../lib/libraryFolder', () => ({
  scanAllSources: vi.fn(async () => ({ sources: [], files: [], failedSources: [] })),
  addFolderSource: vi.fn(async () => {}),
  addFileSources: vi.fn(async () => null),
  removeSource: vi.fn(async () => {}),
}));

import licenses from '../generated/thirdPartyLicenses.json';
import { PRIVACY_POLICY_URL } from '../lib/appInfo';
import { THEME_COLORS } from '../lib/readerSettings';
import { resetSystemThemeForTests } from '../lib/systemTheme';
import AboutScreen from './AboutScreen';
import LibraryScreen from './LibraryScreen';

beforeEach(() => {
  prefs.settings = null;
  prefs.version = '1.4.2';
  resetSystemThemeForTests();
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('style');
});
afterEach(cleanup);

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};

describe('AboutScreen', () => {
  it('shows the name, the installed version, and the offline / collects-nothing statement', async () => {
    render(<AboutScreen onBack={() => {}} />);
    expect(screen.getByRole('heading', { level: 1, name: 'About Vach' })).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('Version 1.4.2'));
    expect(screen.getByText('Works fully offline. Collects nothing.')).toBeTruthy();
    expect(screen.getByText(/asks Android for no permissions at all, not even internet access/)).toBeTruthy();
  });

  it('says "unknown" rather than failing where there is no native app to ask', async () => {
    prefs.version = null;
    render(<AboutScreen onBack={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('Version unknown'));
  });

  it('links to the privacy policy, opened outside the app', () => {
    render(<AboutScreen onBack={() => {}} />);
    const link = screen.getByRole('link', { name: 'Read the full privacy policy online' });
    expect(link.getAttribute('href')).toBe(PRIVACY_POLICY_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('goes back through a button with a spoken label', () => {
    const onBack = vi.fn();
    render(<AboutScreen onBack={onBack} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('lists the open-source components on request, grouped, with their licences', () => {
    render(<AboutScreen onBack={() => {}} />);
    expect(screen.queryByTestId('licence-list')).toBeNull();
    const toggle = screen.getByRole('button', { name: `Show the ${licenses.length} components` });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const list = screen.getByTestId('licence-list');
    expect(screen.getByRole('button', { name: `Hide the ${licenses.length} components` }).getAttribute('aria-expanded')).toBe('true');
    for (const heading of ['App libraries', 'Reading fonts', 'Android libraries']) expect(within(list).getByRole('heading', { level: 3, name: heading })).toBeTruthy();
    expect(within(list).getByText('pdfjs-dist')).toBeTruthy();
    expect(within(list).getByText('mammoth')).toBeTruthy();
    expect(within(list).getAllByText('OFL-1.1').length).toBe(3);
    expect(list.querySelectorAll('.about-licences li').length).toBe(licenses.length);
  });

  it('loads the full licence texts (from the bundle, no network) only when asked', async () => {
    render(<AboutScreen onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Show the \d+ components/ }));
    expect(screen.queryByTestId('licence-text')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the full licence texts' }));
    const text = await screen.findByTestId('licence-text');
    expect(text.textContent).toContain('THIRD-PARTY NOTICES FOR VACH');
    expect(text.textContent).toContain('Apache License');
    expect(text.getAttribute('aria-label')).toBe('Full licence texts');
    expect(text.getAttribute('tabindex')).toBe('0');
  });

  it.each([
    ['sepia', THEME_COLORS.sepia],
    ['night', THEME_COLORS.night],
    ['beige', THEME_COLORS.beige],
    ['custom', { background: '#1a2a3a', text: '#e8f0f8' }],
  ] as const)('is painted in the %s theme', async (theme, colors) => {
    prefs.settings = JSON.stringify(theme === 'custom' ? { theme, customBackground: colors.background, customText: colors.text } : { theme });
    render(<AboutScreen onBack={() => {}} />);
    await waitFor(() => expect(document.documentElement.style.backgroundColor).toBe(rgb(colors.background)));
    const root = screen.getByTestId('about-screen');
    expect(root.style.background).toBe(rgb(colors.background));
    expect(root.style.color).toBe(rgb(colors.text));
  });

  it('every control has an accessible name', () => {
    render(<AboutScreen onBack={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Show the \d+ components/ }));
    for (const el of [...screen.getAllByRole('button'), ...screen.getAllByRole('link')]) expect((el.getAttribute('aria-label') ?? el.textContent ?? '').trim(), el.outerHTML).not.toBe('');
  });
});

describe('LibraryScreen entry to About', () => {
  it('opens About from the sources sheet', async () => {
    const onOpenAbout = vi.fn();
    render(<LibraryScreen onOpenBook={() => {}} onOpenAbout={onOpenAbout} sheetCloseRef={createRef<(() => void) | null>() as { current: (() => void) | null }} />);
    await screen.findByText('Your library is empty');
    fireEvent.click(screen.getByRole('button', { name: 'Sources and settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Sources' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'About Vach, privacy and licences' }));
    expect(onOpenAbout).toHaveBeenCalledTimes(1);
  });
});
