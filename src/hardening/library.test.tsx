import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';

const prefs = vi.hoisted(() => ({ map: new Map<string, string>(), failGet: false, picks: [] as string[][], folderPick: '', skipped: 0, unsupported: 0 }));
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    apply: async () => {},
    pickFiles: async () => ({ uris: prefs.picks.shift() ?? [], skipped: prefs.skipped, unsupported: prefs.unsupported }),
    pickFolder: async () => ({ uri: prefs.folderPick }),
    scanFolder: async () => ({ name: 'x', files: [] }),
    hasPersistedPermission: async () => ({ granted: true }),
    statFile: async ({ uri }: { uri: string }) => ({ file: { name: uri.split('/').pop(), uri, path: uri, size: 1 } }),
  }),
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => {
      if (prefs.failGet) throw new Error('storage unavailable');
      // a read-modify-write window: reads answer a tick late, so two overlapping changes would both read the old list
      await new Promise((r) => setTimeout(r, 5));
      return { value: prefs.map.get(key) ?? null };
    }),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      await new Promise((r) => setTimeout(r, 5));
      prefs.map.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => void prefs.map.delete(key)),
  },
}));

import { addFileSources, addFolderSource, describeSkippedPicks, removeSource, scanAllSources } from '../lib/libraryFolder';
import { MAX_RENDERED_BOOKS } from '../screens/LibraryScreen';

describe('H-13 source changes do not overwrite each other', () => {
  beforeEach(() => {
    prefs.map.clear();
    prefs.picks = [];
  });

  it('two picks in flight at once both end up in the list, and the same file twice is one source', async () => {
    prefs.picks = [['content://a/1.epub', 'content://a/1.epub', 'content://a/2.pdf'], ['content://b/3.docx']];
    await Promise.all([addFileSources(), addFileSources()]);
    const stored = JSON.parse(prefs.map.get('library_sources')!) as { uri: string }[];
    expect(stored.map((s) => s.uri).sort()).toEqual(['content://a/1.epub', 'content://a/2.pdf', 'content://b/3.docx']);
  });

  it('an add and a remove at once do not undo each other', async () => {
    prefs.map.set('library_sources', JSON.stringify([{ type: 'file', uri: 'content://a/old.epub' }]));
    prefs.picks = [['content://a/new.epub']];
    await Promise.all([addFileSources(), removeSource('content://a/old.epub')]);
    const stored = JSON.parse(prefs.map.get('library_sources')!) as { uri: string }[];
    expect(stored.map((s) => s.uri)).toEqual(['content://a/new.epub']);
    void addFolderSource;
    void scanAllSources;
  });
});

describe('H-16 picks that could not be added are said, not dropped in silence', () => {
  beforeEach(() => {
    prefs.map.clear();
    prefs.picks = [];
    prefs.skipped = 0;
    prefs.unsupported = 0;
  });

  it('describes what was left out in one sentence', () => {
    expect(describeSkippedPicks(0, 0)).toBeNull();
    expect(describeSkippedPicks(undefined, undefined)).toBeNull();
    expect(describeSkippedPicks(2, 0)).toBe('Not added: the phone would not keep access to 2 files.');
    expect(describeSkippedPicks(1, 3)).toBe('Not added: 3 files are not a .pdf, .epub or .docx, and the phone would not keep access to 1 file.');
  });

  it('addFileSources hands the native count back, even when nothing at all was added', async () => {
    prefs.picks = [[]];
    prefs.skipped = 1;
    expect(await addFileSources()).toBe('Not added: the phone would not keep access to 1 file.');
    prefs.picks = [['content://a/ok.epub']];
    prefs.skipped = 0;
    expect(await addFileSources()).toBeNull();
    expect(JSON.parse(prefs.map.get('library_sources')!)).toHaveLength(1);
  });
});

describe('H-04 a library of tens of thousands of books', () => {
  it('renders only the first rows and says so (it took 56 s to render 50,000)', async () => {
    vi.resetModules();
    vi.doMock('../lib/libraryFolder', () => ({
      scanAllSources: async () => ({ sources: [{ source: { type: 'folder', uri: 'content://x' }, displayName: 'Books' }], files: Array.from({ length: 5000 }, (_, i) => ({ name: `Book ${i}.epub`, uri: `content://x/${i}`, path: `Book ${i}.epub`, size: 100 + i })), failedSources: [] }),
      addFolderSource: async () => {},
      addFileSources: async () => {},
      removeSource: async () => {},
    }));
    const { default: LibraryScreen } = await import('../screens/LibraryScreen');
    render(<LibraryScreen onOpenBook={() => {}} sheetCloseRef={createRef<(() => void) | null>() as { current: (() => void) | null }} />);
    await waitFor(() => expect(document.querySelectorAll('.book-row').length).toBe(MAX_RENDERED_BOOKS), { timeout: 20000 });
    expect(screen.getByTestId('list-truncated').textContent).toMatch(/Showing the first 300 of 5,000 books/);
    expect(screen.getByText('5000 books')).toBeTruthy(); // the count is of everything
    // searching narrows within ALL the books, not just the rendered ones
    fireEvent.change(document.querySelector('input')!, { target: { value: 'Book 4999' } });
    await waitFor(() => expect(document.querySelectorAll('.book-row').length).toBe(1));
    expect(screen.queryByTestId('list-truncated')).toBeNull();
  }, 60000);

  afterEach(() => cleanup());
});
