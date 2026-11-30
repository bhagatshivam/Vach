// Accessibility of the library: what TalkBack and a keyboard get. (Sizes and contrast are measured in real
// Chromium by scripts/verify/a11y-chromium.mjs; jsdom does no layout.)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';

const prefs = vi.hoisted(() => ({ settings: null as string | null }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ apply: async () => {} }) }));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: key === 'reader_settings' ? prefs.settings : null })),
    set: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  },
}));
vi.mock('../lib/libraryFolder', () => ({
  scanAllSources: vi.fn(),
  addFolderSource: vi.fn(async () => {}),
  addFileSources: vi.fn(async () => null),
  removeSource: vi.fn(async () => {}),
}));

import * as library from '../lib/libraryFolder';
import { resetSystemThemeForTests } from '../lib/systemTheme';
import LibraryScreen from './LibraryScreen';

const scan = vi.mocked(library.scanAllSources);
const file = (name: string) => ({ name, uri: `content://x/${name}`, path: name, size: 1000 });

beforeEach(() => {
  prefs.settings = null;
  resetSystemThemeForTests();
  scan.mockResolvedValue({
    sources: [{ source: { uri: 'content://tree/1', type: 'folder' }, displayName: 'Books' }],
    failedSources: [{ source: { uri: 'content://tree/2', type: 'folder' }, displayName: 'Old folder', reason: 'permission-revoked' }],
    files: [file('Moby Dick.epub'), file('Manual.pdf'), file('Notes.docx')],
  } as never);
});
afterEach(cleanup);

function renderLibrary(onOpenBook = vi.fn()) {
  render(<LibraryScreen onOpenBook={onOpenBook} sheetCloseRef={createRef<(() => void) | null>() as { current: (() => void) | null }} />);
  return onOpenBook;
}

describe('library accessibility', () => {
  it('every book is a real button that TalkBack reads as one sentence, and opens the book', async () => {
    const onOpen = renderLibrary();
    const rows = await screen.findAllByRole('button', { name: /EPUB|PDF|DOCX/ });
    const names = rows.map((r) => r.getAttribute('aria-label'));
    expect(names).toContain('Moby Dick, EPUB');
    expect(names).toContain('Manual, PDF');
    expect(names).toContain('Notes, DOCX');
    fireEvent.click(screen.getByRole('button', { name: 'Manual, PDF' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ name: 'Manual.pdf' }));
    // The list is still a list of three items.
    expect(screen.getByRole('list').querySelectorAll('li').length).toBe(3);
  });

  it('the sort control says which order is on', async () => {
    renderLibrary();
    const group = await screen.findByRole('group', { name: 'Sort order' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    expect(buttons.every((b) => b.hasAttribute('aria-pressed'))).toBe(true);
  });

  it('Remove buttons name what they remove (the banner and the sheet)', async () => {
    renderLibrary();
    expect(await screen.findByRole('button', { name: 'Remove Old folder' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sources and settings' }));
    expect(within(screen.getByRole('dialog', { name: 'Sources' })).getByRole('button', { name: 'Remove Books' })).toBeTruthy();
  });

  it('the sources sheet is a labelled dialog and focus moves into it', async () => {
    renderLibrary();
    await screen.findByRole('group', { name: 'Sort order' });
    fireEvent.click(screen.getByRole('button', { name: 'Sources and settings' }));
    const dialog = screen.getByRole('dialog', { name: 'Sources' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Close' })));
  });

  it('an error is announced', async () => {
    scan.mockRejectedValue(new Error('boom'));
    renderLibrary();
    expect((await screen.findByRole('alert')).textContent).toContain('boom');
  });

  it('the scanning message is a status', async () => {
    scan.mockImplementation(() => new Promise(() => {}));
    renderLibrary();
    expect((await screen.findByRole('status')).textContent).toContain('Scanning');
  });

  it('icon-only controls have labels', async () => {
    renderLibrary();
    await screen.findByRole('group', { name: 'Sort order' });
    for (const name of ['Add books', 'Sources and settings']) expect(screen.getByRole('button', { name })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search your library' }), { target: { value: 'moby' } });
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeTruthy();
  });
});
