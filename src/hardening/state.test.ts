import { beforeEach, describe, expect, it, vi } from 'vitest';

// Persistence under attack: corrupt, truncated, hostile and transiently failing storage. Preferences is faked with a Map that can be told to fail.
const store = vi.hoisted(() => ({ map: new Map<string, string>(), failGet: 0, failSet: 0, log: [] as string[] }));
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => {
      if (store.failGet > 0) {
        store.failGet--;
        throw new Error('storage unavailable');
      }
      return { value: store.map.get(key) ?? null };
    }),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      if (store.failSet > 0) {
        store.failSet--;
        throw new Error('storage full');
      }
      store.map.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => void store.map.delete(key)),
  },
}));

import { __resetForTests, bookKey, ensureIndexLoaded, loadPosition, markOpened, savePosition } from '../lib/readingPosition';
import { DEFAULT_READER_SETTINGS, getReaderSettings } from '../lib/readerSettings';

const file = { name: 'Book.epub', size: 1234 };
const POS = (v: string) => store.map.set(`reading_position:${bookKey(file)}`, v);

beforeEach(() => {
  store.map.clear();
  store.failGet = 0;
  store.failSet = 0;
  __resetForTests();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('saved positions', () => {
  it.each([
    ['empty string', ''],
    ['not JSON', '{oops'],
    ['truncated JSON', '{"anchor":{"chapterIndex":3,"blockIndex":'],
    ['null', 'null'],
    ['an array', '[1,2,3]'],
    ['a number', '42'],
    ['negative chapter', '{"anchor":{"chapterIndex":-1,"blockIndex":0,"blockFraction":0},"name":"x","size":1,"savedAt":1}'],
    ['fractional index', '{"anchor":{"chapterIndex":1.5,"blockIndex":0,"blockFraction":0},"name":"x","size":1,"savedAt":1}'],
    ['NaN-ish fraction', '{"anchor":{"chapterIndex":1,"blockIndex":0,"blockFraction":"NaN"},"name":"x","size":1,"savedAt":1}'],
    ['huge index', '{"anchor":{"chapterIndex":1e308,"blockIndex":1e308,"blockFraction":9},"name":"x","size":1,"savedAt":1}'],
    ['__proto__ anchor', '{"anchor":{"__proto__":{"chapterIndex":1}},"name":"x","size":1,"savedAt":1}'],
  ])('a stored position that is %s loads as nothing or as something safe, never throws', async (_name, value) => {
    POS(value);
    const loaded = await loadPosition(file);
    if (loaded) {
      expect(Number.isInteger(loaded.anchor.chapterIndex) && loaded.anchor.chapterIndex >= 0).toBe(true);
      expect(Number.isInteger(loaded.anchor.blockIndex) && loaded.anchor.blockIndex >= 0).toBe(true);
      expect(loaded.anchor.blockFraction).toBeGreaterThanOrEqual(0);
      expect(loaded.anchor.blockFraction).toBeLessThanOrEqual(1);
    }
  });

  it('a 5 MB stored value is read without trouble', async () => {
    POS('x'.repeat(5 * 1024 * 1024));
    expect(await loadPosition(file)).toBeNull();
  });
});

describe('the progress index', () => {
  it('survives garbage entries and a __proto__ key without polluting anything', async () => {
    store.map.set('reading_progress_index', '{"__proto__":{"lastOpenedAt":1,"progressFraction":0.5},"constructor":{"lastOpenedAt":1,"progressFraction":0.5},"a":{"lastOpenedAt":"x"},"b":null,"c":{"lastOpenedAt":5,"progressFraction":7}}');
    const index = await ensureIndexLoaded();
    expect(({} as Record<string, unknown>).lastOpenedAt).toBeUndefined();
    expect(index.c).toEqual({ lastOpenedAt: 5, progressFraction: 1 });
    expect(index.a).toBeUndefined();
    // a book whose key is one of Object.prototype's own names must not read through to it
    expect(Object.getPrototypeOf(index)).toBeNull();
  });

  it('recovers after a transient storage failure instead of staying broken until the app restarts', async () => {
    store.failGet = 1;
    await expect(markOpened(file)).rejects.toThrow();
    // the next attempt is a fresh one
    await markOpened(file);
    await savePosition(file, { chapterIndex: 2, blockIndex: 1, blockFraction: 0.5 }, 0.3);
    expect((await loadPosition(file))?.anchor.chapterIndex).toBe(2);
  });

  it('a write that fails does not stop later writes, and the failure does not reach the caller as a crash of the queue', async () => {
    await markOpened(file);
    store.failSet = 1;
    await savePosition(file, { chapterIndex: 1, blockIndex: 0, blockFraction: 0 }, 0.1);
    await savePosition(file, { chapterIndex: 4, blockIndex: 0, blockFraction: 0 }, 0.4);
    expect((await loadPosition(file))?.anchor.chapterIndex).toBe(4);
  });

  it('two books with the same name and size are not told apart (their positions share a key)', () => {
    expect(bookKey({ name: 'a.epub', size: 1 })).toBe(bookKey({ name: 'a.epub', size: 1 }));
  });
});

describe('reader settings', () => {
  it.each([
    ['not JSON', '{'],
    ['null', 'null'],
    ['an array', '[]'],
    ['a string', '"sepia"'],
    ['garbage values', '{"fontSize":"huge","lineHeight":-5,"theme":"__proto__","fontFamily":{"a":1},"customBackground":"url(http://evil.example)","customText":"red"}'],
    ['out of range', '{"fontSize":1e9,"lineHeight":1e-9}'],
    ['css injection in colours', '{"theme":"custom","customBackground":"#000;background:url(//evil.example)","customText":"#fff}"}'],
  ])('settings that are %s load as valid settings', async (_name, value) => {
    store.map.set('reader_settings', value);
    const s = await getReaderSettings();
    expect(s.fontSize).toBeGreaterThanOrEqual(14);
    expect(s.fontSize).toBeLessThanOrEqual(28);
    expect(s.lineHeight).toBeGreaterThanOrEqual(1.2);
    expect(s.lineHeight).toBeLessThanOrEqual(2.2);
    expect(['sepia', 'night', 'beige', 'custom']).toContain(s.theme);
    expect(s.customBackground).toMatch(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    expect(s.customText).toMatch(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  });

  it('a storage failure while reading settings gives the defaults, not an exception', async () => {
    store.failGet = 1;
    expect(await getReaderSettings()).toEqual(DEFAULT_READER_SETTINGS);
  });
});
