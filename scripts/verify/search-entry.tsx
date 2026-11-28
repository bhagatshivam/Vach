// Runs INSIDE headless Chromium (bundled by search-chromium.mjs): the measure harness (window.mm / window.frame) plus what the
// search checks need - the index cost of a whole book built outside the reader (the same loadChapterForSearch + htmlToSearchText
// + SearchIndex the reader uses), and a way to pick a rare phrase from it. Test tooling only; nothing here ships in the app.
import './measure-entry';
import { createFileSource } from '../../src/lib/fileBridge';
import { openEpubFile } from '../../src/lib/epubFile';
import { openDocxFile } from '../../src/lib/docxFile';
import { openPdf } from '../../src/lib/pdf';
import { pdfAsBook } from '../../src/lib/pdfBook';
import type { EpubBook } from '../../src/lib/epub';
import { htmlToSearchText } from '../../src/lib/search';
import { SearchIndex } from '../../src/lib/searchIndex';

let book: EpubBook | null = null;
let index: SearchIndex | null = null;

const api = {
  async openForIndex(fileName: string) {
    const uri = `content://x/${fileName}`;
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.pdf')) book = pdfAsBook(await openPdf(await createFileSource(uri), fileName));
    else if (lower.endsWith('.docx')) book = await openDocxFile(uri, 'Sample');
    else book = await openEpubFile(uri, fileName);
    return { chapters: book.chapterCount };
  },

  /** Indexes the whole open book, one chapter at a time, and says what it cost. */
  async runIndex() {
    const b = book!;
    index = new SearchIndex(b.chapterCount);
    const t0 = performance.now();
    let slowest = 0;
    for (let i = 0; i < b.chapterCount; i++) {
      const s = performance.now();
      const html = await b.loadChapterForSearch!(i);
      const text = htmlToSearchText(html);
      index.add(i, text);
      slowest = Math.max(slowest, performance.now() - s);
    }
    return { chapters: b.chapterCount, chars: index.size, totalMs: Math.round(performance.now() - t0), slowestChapterMs: Math.round(slowest), blobUrls: b.images.liveUrlCount };
  },

  /** A three-word phrase that occurs a handful of times, as far apart as possible: something to search for and tap far away. */
  pickPhrase(minCount = 3, maxCount = 8, wordsInPhrase = 3, minLetters = 3) {
    const idx = index!;
    const seen = new Map<string, { count: number; first: number; last: number }>();
    const plain = new RegExp(`^[a-z]{${minLetters},}$`);
    for (let c = 0; c < idx.total; c++) {
      const words = (idx.textOf(c) ?? '').split(' ');
      for (let w = 0; w + wordsInPhrase <= words.length; w++) {
        const run = words.slice(w, w + wordsInPhrase);
        if (!run.every((x) => plain.test(x))) continue;
        const key = run.join(' ');
        const hit = seen.get(key);
        if (hit) {
          hit.count++;
          hit.last = c;
        } else seen.set(key, { count: 1, first: c, last: c });
      }
    }
    // The count is made a second way, independent of the matcher: lower-case the text and count the phrase in it (the text has
    // no accents here, and single spaces).
    // Candidates by the cheap count (which is at most the true one), widest apart first; the true count is made for a few.
    const candidates = [...seen].filter(([, v]) => v.count >= 1 && v.count <= maxCount && v.last > v.first).sort((a, b) => b[1].last - b[1].first - (a[1].last - a[1].first));
    for (const [phrase, v] of candidates.slice(0, 60)) {
      const count = api.countOf(phrase);
      if (count >= minCount && count <= maxCount) return { phrase, count, first: v.first, last: v.last };
    }
    return null;
  },

  /** How many times `phrase` (lower case, single spaces) is in the indexed text, ignoring case, counted without the matcher. */
  countOf(phrase: string): number {
    const idx = index!;
    let n = 0;
    for (let c = 0; c < idx.total; c++) {
      const text = (idx.textOf(c) ?? '').toLowerCase();
      for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + phrase.length)) n++;
    }
    return n;
  },

  release() {
    book?.close();
    book = null;
    index?.clear();
    index = null;
  },
};

(globalThis as unknown as { sm: typeof api }).sm = api;
