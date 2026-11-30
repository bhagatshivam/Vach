import { describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

if (typeof (Promise as unknown as { try?: unknown }).try !== 'function') {
  (Promise as unknown as { try: (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => Promise<unknown> }).try = (fn, ...args) => new Promise((resolve) => resolve(fn(...args)));
}
vi.mock('../lib/pdfWorkerEntry.ts?worker&url', () => ({ default: pathToFileURL(`${process.cwd()}/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs`).href }));

import { PAGE_ERROR_HTML, extractPage } from '../lib/pdf';
import { PdfPageExtractor } from '../lib/pdfPages';

// H-03: one page that keeps pdf.js busy must not stop the book: it becomes the error placeholder after the time allowed and the next page is read.
function fakeDoc(behaviour: (pageNumber: number) => Promise<unknown>): PDFDocumentProxy {
  return {
    getPage: async (n: number) => ({
      getTextContent: () => behaviour(n),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
      getViewport: () => ({ width: 100, height: 100 }),
      view: [0, 0, 100, 100],
      rotate: 0,
      cleanup: () => {},
    }),
  } as unknown as PDFDocumentProxy;
}
const text = (s: string) => ({ items: [{ str: s, transform: [1, 0, 0, 1, 10, 50], height: 12, width: 80 }] });

describe('a page that never finishes', () => {
  it('becomes the "could not be loaded" placeholder after the time allowed', async () => {
    const doc = fakeDoc(() => new Promise(() => {}));
    const started = Date.now();
    const page = await extractPage(doc, 1, null, 150);
    expect(page.html).toBe(PAGE_ERROR_HTML);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('does not hold up the pages behind it in the extractor (the book still opens)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const doc = fakeDoc((n) => (n === 2 ? new Promise(() => {}) : Promise.resolve(text(`page ${n} is fine`))));
    const extractor = new PdfPageExtractor((index) => extractPage(doc, index, null, 150));
    const [first, stuck, third] = await Promise.all([extractor.load(0), extractor.load(1), extractor.load(2)]);
    expect(first.html).toContain('page 1 is fine');
    expect(stuck.html).toBe(PAGE_ERROR_HTML);
    expect(third.html).toContain('page 3 is fine');
  });

  it('a page that finishes in time is untouched, and a page that fails still becomes the placeholder', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await extractPage(fakeDoc(async () => text('quick page')), 0, null, 150)).html).toContain('quick page');
    expect((await extractPage(fakeDoc(async () => Promise.reject(new Error('bad page'))), 0, null, 150)).html).toBe(PAGE_ERROR_HTML);
  });
});
