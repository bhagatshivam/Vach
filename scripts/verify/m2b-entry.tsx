// Runs INSIDE headless Chromium (bundled by pdf-m2b-chromium.mjs): the measure harness (window.mm / window.frame, the REAL reader) plus
// a way to switch M2b on and off and to read what a page's extraction gives with it on and off. Test tooling only.
import './measure-entry';
import { createFileSource } from '../../src/lib/fileBridge';
import { openPdf, setPdfFallbackPolicy, setPdfImagePlacement } from '../../src/lib/pdf';
import { pdfAsBook } from '../../src/lib/pdfBook';
import { htmlToSearchText } from '../../src/lib/search';

const leafBlocks = (html: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.body.querySelectorAll('p,h1,h2,h3,h4,li,pre,blockquote,table,img,figure')).filter((e) => !e.closest('[data-vach-ui]') && !e.parentElement?.closest('figure:not([data-vach-ui])')).map((e) => `${e.tagName.toLowerCase()}:${(e.textContent ?? '').trim()}`);
};

const api = {
  enable(on: boolean) {
    setPdfImagePlacement(on);
  },

  policy(policy: 'text' | 'raster') {
    setPdfFallbackPolicy(policy);
  },

  /** Every page of a PDF read as the reader reads it and as search reads it, with M2b `on` or off. */
  async pages(file: string, on: boolean, limit = 1000) {
    setPdfImagePlacement(on);
    const handle = await openPdf(await createFileSource(`content://x/${file}`), file);
    const book = pdfAsBook(handle);
    const out: Array<{ html: string; search: string; blocks: string[]; m2b: unknown; kind: string }> = [];
    for (let i = 0; i < Math.min(limit, book.chapterCount); i++) {
      const page = await handle.loadPage(i);
      const forSearch = await book.loadChapterForSearch!(i);
      out.push({ html: page.html, search: htmlToSearchText(forSearch), blocks: leafBlocks(page.html), m2b: page.m2b ?? null, kind: page.pageKind });
    }
    const blobsWhileOpen = book.images.liveUrlCount;
    book.close();
    return { pages: out, blobsWhileOpen, blobsAfterClose: book.images.liveUrlCount };
  },

  /** Time to extract the first `count` pages with M2b on or off (CPU time is the caller's to slow down). */
  async timeExtract(file: string, on: boolean, count: number) {
    setPdfImagePlacement(on);
    const handle = await openPdf(await createFileSource(`content://x/${file}`), file);
    const book = pdfAsBook(handle); // attaches the image store: without it M2b does not run
    const t0 = performance.now();
    for (let i = 0; i < Math.min(count, handle.numPages); i++) await handle.loadPage(i);
    const ms = performance.now() - t0;
    book.close();
    return Math.round(ms);
  },
};
(globalThis as unknown as { m2b: typeof api }).m2b = api;
