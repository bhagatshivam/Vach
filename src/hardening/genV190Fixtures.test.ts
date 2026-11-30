import { describe, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Writes src/hardening/fixtures/v1.9.0.json by running the REAL storage code of the v1.9.0 tag against a fake Preferences. Skipped unless
// GEN_V190=1 (scripts/hardening/gen-v190-fixtures.sh sets it): the committed JSON is what the migration test reads.
const store = vi.hoisted(() => new Map<string, string>());
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: store.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void store.set(key, value),
    remove: async ({ key }: { key: string }) => void store.delete(key),
  },
}));

describe.skipIf(process.env.GEN_V190 !== '1')('generate the v1.9.0 fixtures', () => {
  it('runs the v1.9.0 modules and records what they stored', async () => {
    const dir = join(process.cwd(), 'src/hardening/_v190');
    mkdirSync(dir, { recursive: true });
    try {
      for (const f of ['readingPosition', 'readerSettings']) {
        writeFileSync(join(dir, `${f}.ts`), execFileSync('git', ['show', `v1.9.0:src/lib/${f}.ts`], { encoding: 'utf8' }));
      }
      const positions = await import(/* @vite-ignore */ join(dir, 'readingPosition.ts'));
      const settings = await import(/* @vite-ignore */ join(dir, 'readerSettings.ts'));
      await settings.saveReaderSettings({ fontFamily: 'sans', fontSize: 22, lineHeight: 1.8, theme: 'night', customBackground: '#102030', customText: '#eeeeee' });
      const book = { name: 'The Long Road.epub', size: 482113 };
      await positions.markOpened(book);
      await positions.savePosition(book, { chapterIndex: 7, blockIndex: 12, blockFraction: 0.35 }, 0.42);
      const other = { name: 'Notes on Water.pdf', size: 99120 };
      await positions.markOpened(other);
      await positions.savePosition(other, { chapterIndex: 120, blockIndex: 0, blockFraction: 0 }, 0.99);
      const out: Record<string, string> = Object.fromEntries(store);
      // what v1.9.0 wrote for the library (libraryFolder.ts there: SOURCES_KEY holds JSON.stringify(sources); LEGACY_FOLDER_URI_KEY was a bare uri)
      out.library_sources = JSON.stringify([{ type: 'folder', uri: 'content://com.android.externalstorage.documents/tree/primary%3ABooks' }, { type: 'file', uri: 'content://com.android.providers.downloads.documents/document/42' }]);
      out.library_sort_mode = 'title';
      writeFileSync(join(process.cwd(), 'src/hardening/fixtures/v1.9.0.json'), JSON.stringify({ tag: 'v1.9.0', books: [book, other], stored: out }, null, 2) + '\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
