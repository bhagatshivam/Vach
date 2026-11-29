import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from './fixtures/v1.9.0.json';

// Data written by the FIRST published version (v1.9.0) - fixtures/v1.9.0.json is what that tag's own storage code wrote
// (scripts/hardening/gen-v190-fixtures.sh) - must still load with this build, and the next save must keep it readable.
const store = vi.hoisted(() => ({ map: new Map<string, string>() }));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: store.map.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void store.map.set(key, value),
    remove: async ({ key }: { key: string }) => void store.map.delete(key),
  },
}));
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    hasPersistedPermission: async () => ({ granted: true }),
    scanFolder: async () => ({ name: 'Books', files: [{ name: 'The Long Road.epub', uri: 'content://x/1', path: 'The Long Road.epub', size: 482113 }] }),
    statFile: async ({ uri }: { uri: string }) => ({ file: { name: 'one.pdf', uri, path: 'one.pdf', size: 5 } }),
  }),
}));

import { ANCHOR_VERSION, __resetForTests, anchorForRestore, bookKey, ensureIndexLoaded, loadPosition, markOpened, savePosition } from '../lib/readingPosition';
import { getReaderSettings } from '../lib/readerSettings';
import { loadSortMode } from '../lib/librarySort';
import { scanAllSources } from '../lib/libraryFolder';
import { restoreWindowStart } from '../lib/chapterWindow';

const [longRoad, water] = fixtures.books;

beforeEach(() => {
  store.map = new Map(Object.entries(fixtures.stored));
  __resetForTests();
});

describe('what v1.9.0 stored still loads', () => {
  it('the book keys are the same: every saved position is still found under its book', () => {
    expect(`reading_position:${bookKey(longRoad)}`).toBe('reading_position:1ocxyeh');
    expect(`reading_position:${bookKey(water)}`).toBe('reading_position:6itegr');
  });

  it('a saved position (no anchorVersion in v1.9.0) loads and restores to the same place', async () => {
    const stored = await loadPosition(longRoad);
    expect(stored).not.toBeNull();
    expect(stored!.anchor).toEqual({ chapterIndex: 7, blockIndex: 12, blockFraction: 0.35 });
    expect(stored!.anchorVersion).toBe(1);
    expect(anchorForRestore(stored!)).toEqual({ chapterIndex: 7, blockIndex: 12, blockFraction: 0.35 });
  });

  it('the progress index (recently read, Continue reading) loads', async () => {
    const index = await ensureIndexLoaded();
    expect(index[bookKey(longRoad)]).toMatchObject({ progressFraction: 0.42 });
    expect(index[bookKey(water)].progressFraction).toBe(0.99);
  });

  it('the reader settings load unchanged', async () => {
    expect(await getReaderSettings()).toEqual({ fontFamily: 'sans', fontSize: 22, lineHeight: 1.8, theme: 'night', customBackground: '#102030', customText: '#eeeeee' });
  });

  it('the sort mode and the sources (a folder and a single file) load', async () => {
    expect(await loadSortMode()).toBe('title');
    const scan = await scanAllSources();
    expect(scan.sources).toHaveLength(2);
    expect(scan.files.map((f) => f.name).sort()).toEqual(['The Long Road.epub', 'one.pdf']);
  });

  it('a library that is only the OLD single folder key (before several sources) is migrated, and the old key goes', async () => {
    store.map = new Map([['library_folder_uri', 'content://com.android.externalstorage.documents/tree/primary%3AOld']]);
    const scan = await scanAllSources();
    expect(scan.sources).toHaveLength(1);
    expect(JSON.parse(store.map.get('library_sources')!)).toEqual([{ type: 'folder', uri: 'content://com.android.externalstorage.documents/tree/primary%3AOld' }]);
    expect(store.map.has('library_folder_uri')).toBe(false);
  });

  it('opening and reading on top of v1.9.0 data keeps everything readable: the new save is versioned and the other book\'s data is untouched', async () => {
    await markOpened(longRoad);
    await savePosition(longRoad, { chapterIndex: 9, blockIndex: 3, blockFraction: 0.5 }, 0.5);
    __resetForTests();
    const again = await loadPosition(longRoad);
    expect(again!.anchorVersion).toBe(ANCHOR_VERSION);
    expect(again!.anchor.chapterIndex).toBe(9);
    expect((await loadPosition(water))!.anchor.chapterIndex).toBe(120);
    const index = await ensureIndexLoaded();
    expect(index[bookKey(water)].progressFraction).toBe(0.99);
  });
});

describe('a book that is not the book it was', () => {
  it('replaced by a file of a different size: its old position is not applied to it', async () => {
    expect(await loadPosition({ name: longRoad.name, size: longRoad.size + 1 })).toBeNull();
  });

  it('replaced by a SHORTER book of the same name and size: a position past the end opens at the last chapter, not outside the book', () => {
    const stored = { anchor: { chapterIndex: 120, blockIndex: 40, blockFraction: 0.9 }, anchorVersion: 1 };
    const target = anchorForRestore(stored);
    expect(restoreWindowStart(target.chapterIndex, 5)).toBe(3); // the chapter before the last of 5, never negative or past the end
    expect(restoreWindowStart(target.chapterIndex, 0)).toBe(0);
    expect(restoreWindowStart(-7, 5)).toBe(0);
  });

  it('data from a NEWER build (an anchor version this build does not know) restores to the start of its chapter', () => {
    expect(anchorForRestore({ anchor: { chapterIndex: 4, blockIndex: 9, blockFraction: 0.7 }, anchorVersion: ANCHOR_VERSION + 5 })).toEqual({ chapterIndex: 4, blockIndex: 0, blockFraction: 0 });
  });
});
