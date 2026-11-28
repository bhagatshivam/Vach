import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import type { LibraryFile } from '../lib/libraryFolder';
import { HIGHLIGHT_NAME } from '../lib/searchHighlight';

// Search through the whole reader: the index fills in the background, results appear while it does, a tap goes to a match in a
// chapter that is NOT mounted (the window is reopened at it, as a Contents jump does), the match is highlighted and scrolled
// into place, previous/next step through the matches, and Back closes the sheet. A fake 40-chapter book whose layout is modelled
// (each chapter 2,000px, stacked from the first one mounted).

vi.mock('@capacitor/preferences', () => ({
  Preferences: { get: vi.fn(async () => ({ value: null })), set: vi.fn(async () => {}), remove: vi.fn(async () => {}) },
}));
vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(async () => ({ remove: async () => {} })), exitApp: vi.fn() },
}));
vi.mock('../lib/fileBridge', () => ({
  FileTooLargeError: class extends Error {},
  createFileSource: async () => ({ size: 1, read: async () => new Uint8Array(1) }),
}));
vi.setConfig({ testTimeout: 30_000 });

const CHAPTERS = 40;
const H = 2000;
const VH = 800;

const fake = vi.hoisted(() => ({ opens: 0, searchable: true, pdf: false, scannedPages: false, mixedPages: false, titleOf: (i: number) => `Chapter ${i + 1}` }));

const html = (i: number) => `<p>CH_${i} alpha</p><p>The needle number ${i} is here</p><p>CH_${i} beta needle</p>`;

vi.mock('../lib/epubFile', async () => {
  const { ImageStore } = await import('../lib/imageProcessor');
  return {
    openEpubFile: async () => {
      fake.opens++;
      return {
        images: new ImageStore(),
        close() {},
        toc: async () => [],
        chapterWeights: null,
        title: 'Searchable',
        chapterCount: CHAPTERS,
        loadChapter: async (i: number) => html(i),
        ...(fake.searchable ? { loadChapterForSearch: async (i: number) => html(i) } : {}),
        stream: async function* (startIndex = 0) {
          yield { type: 'title', title: 'Searchable' };
          yield { type: 'total', count: CHAPTERS };
          for (let i = startIndex; i < CHAPTERS; i++) yield { type: 'chapter', html: html(i) };
        },
      };
    },
  };
});

vi.mock('../lib/pdf', () => ({
  openPdf: async () => ({
    title: 'A PDF',
    numPages: 40,
    loadPage: async (i: number, priority = 0) =>
      fake.mixedPages && priority >= 0
        ? { html: `<figure class="pdf-page pdf-page-mixed" id="pdf-page-${i + 1}" style="aspect-ratio:1/1"><p hidden>CH_${i}</p><img class="pdf-page-img" alt=""/></figure>`, pageKind: 'text' }
        : fake.scannedPages
        ? { html: `<figure class="pdf-page" id="pdf-page-${i + 1}" style="aspect-ratio:1/1"><img class="pdf-page-img" alt=""/></figure>`, pageKind: 'raster' }
        : { html: html(i), pageKind: 'text' },
    cancelPending: () => 0,
    streamChapters: async function* (start = 0) {
      yield { type: 'title', title: 'A PDF' };
      yield { type: 'total', count: 40 };
      for (let i = start; i < 40; i++) yield { type: 'chapter', html: fake.scannedPages ? `<figure class="pdf-page" id="pdf-page-${i + 1}"><img class="pdf-page-img"/></figure>` : html(i), pageKind: fake.scannedPages ? 'raster' : 'text' };
    },
    getOutline: async () => [],
    renderPageImage: () => ({ promise: new Promise(() => {}), cancel() {} }),
    destroy() {},
  }),
}));

const epubFile: LibraryFile = { name: 'book.epub', uri: 'content://x/book.epub', path: 'book.epub', size: 1000 };
const pdfFile: LibraryFile = { name: 'book.pdf', uri: 'content://x/book.pdf', path: 'book.pdf', size: 1000 };

let scrollY = 0;
const originalRect = Element.prototype.getBoundingClientRect;
const originalInnerHeight = window.innerHeight;
const highlights = new Map<string, { ranges: Range[] }>();
class FakeHighlight {
  ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}

const chapterNumber = (el: Element) => Number(/CH_(\d+)/.exec(el.textContent ?? '')?.[1] ?? -1);
const mounted = () => Array.from(document.querySelectorAll('.reader-content > section.chapter')).map(chapterNumber);
const range = () => {
  const m = mounted();
  return `${m[0]}-${m.at(-1)}`;
};
const highlighted = () => highlights.get(HIGHLIGHT_NAME)?.ranges.map((r) => r.toString()) ?? [];

beforeEach(() => {
  scrollY = 0;
  fake.opens = 0;
  fake.searchable = true;
  fake.scannedPages = false;
  fake.mixedPages = false;
  highlights.clear();
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal('Highlight', FakeHighlight);
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'innerHeight', { value: VH, configurable: true, writable: true });
  Object.defineProperty(window, 'scrollY', { get: () => scrollY, configurable: true });
  Object.defineProperty(document, 'fonts', { value: { ready: Promise.resolve(), load: async () => [] }, configurable: true });
  window.scrollTo = vi.fn((arg: ScrollToOptions | number) => {
    if (typeof arg === 'object' && typeof arg.top === 'number') scrollY = arg.top;
  }) as unknown as typeof window.scrollTo;
  window.scrollBy = vi.fn((arg: ScrollToOptions | number) => {
    if (typeof arg === 'object' && typeof arg.top === 'number') scrollY += arg.top;
  }) as unknown as typeof window.scrollBy;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 360, width: 360, height, x: 0, y: top, toJSON: () => ({}) });
    const chapter = this.classList.contains('chapter') ? this : this.closest('.chapter');
    if (!chapter?.parentElement) return rect(0, 0);
    const first = chapterNumber(chapter.parentElement.querySelector(':scope > .chapter')!);
    const top = (chapterNumber(chapter) - first) * H - scrollY;
    if (chapter === this) return rect(top, H);
    const blocks = Array.from(chapter.children);
    const blockHeight = H / Math.max(1, blocks.length);
    return rect(top + Math.max(0, blocks.indexOf(this as Element)) * blockHeight, blockHeight);
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Element.prototype.getBoundingClientRect = originalRect;
  Object.defineProperty(window, 'innerHeight', { value: originalInnerHeight, configurable: true, writable: true });
  vi.restoreAllMocks();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
async function settle(frames = 12) {
  for (let i = 0; i < frames; i++) {
    await act(async () => {
      await frame();
      await Promise.resolve();
    });
  }
}

async function openReader(file = epubFile) {
  const overlayCloseRef = createRef<(() => void) | null>() as { current: (() => void) | null };
  const { default: ReaderScreen } = await import('./ReaderScreen');
  const view = render(<ReaderScreen file={file} onBack={() => {}} overlayCloseRef={overlayCloseRef} />);
  await waitFor(() => expect(view.container.querySelector('.reader-content:not(.pre-reveal) .chapter')).not.toBeNull());
  await settle();
  return { view, overlayCloseRef };
}

async function search(query: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Search in this book' }));
  const box = await screen.findByRole('searchbox');
  fireEvent.change(box, { target: { value: query } });
  return box;
}

describe('ReaderScreen - searching a book', () => {
  it('the search button opens the sheet; results appear while the book is still being indexed, then the whole book is searched', async () => {
    await openReader();
    await search('needle');
    // results are there before the book is fully indexed, and say how far it has got
    await waitFor(() => expect(document.querySelectorAll('.search-result').length).toBeGreaterThan(0), { timeout: 5000 });
    await waitFor(() => expect(screen.getByText('Whole book indexed')).toBeTruthy(), { timeout: 20000 });
    await waitFor(() => expect(screen.getByText(/80 matches/)).toBeTruthy()); // 2 in each of 40 chapters
    expect(document.querySelectorAll('.search-group')).toHaveLength(40);
    // and Indexed N% was shown on the way (a bar existed until it finished)
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('a book that cannot hand over its text has no search button', async () => {
    fake.searchable = false;
    await openReader();
    expect(screen.queryByRole('button', { name: 'Search in this book' })).toBeNull();
  });

  it('tapping a match in a chapter that is not mounted takes the reader there, with the match highlighted and in a comfortable place', async () => {
    await openReader();
    await search('needle');
    await waitFor(() => expect(screen.getByText('Whole book indexed')).toBeTruthy(), { timeout: 20000 });
    expect(mounted()).not.toContain(30);
    const opensBefore = fake.opens;
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 30/ })[0]);

    await waitFor(() => expect(mounted()).toContain(30), { timeout: 10000 });
    await waitFor(() => expect(highlighted()).toEqual(['needle']), { timeout: 10000 });
    expect(fake.opens).toBeGreaterThan(opensBefore); // the window was reopened at it, as a Contents jump does
    expect(screen.queryByRole('dialog', { name: 'Search in this book' })).toBeNull(); // the sheet closed
    // the highlighted text is the match in chapter 30 ("The needle number 30 is here" is its first needle)
    const range = highlights.get(HIGHLIGHT_NAME)!.ranges[0];
    expect(range.startContainer.parentElement!.textContent).toBe('The needle number 30 is here');
    // scrolled so the match is a third of the way down the screen (the paragraph is the 2nd of 3: 2000/3 into the chapter)
    const chapterTop = (30 - mounted()[0]) * H;
    expect(scrollY).toBeCloseTo(chapterTop + H / 3 - VH * 0.3, 0);
    // the bar to step through the matches
    expect(screen.getByRole('group', { name: 'Search matches' }).textContent).toMatch(/\d+ of 80/);
  });

  it('next and previous step through the matches, within a chapter and across chapters, wrapping at the ends', async () => {
    await openReader();
    await search('needle');
    await waitFor(() => expect(screen.getByText('Whole book indexed')).toBeTruthy(), { timeout: 20000 });
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 0 is here/ })[0]);
    await waitFor(() => expect(highlighted()).toEqual(['needle']));
    const at = () => screen.getByRole('group', { name: 'Search matches' }).querySelector('.search-nav-count')!.textContent;
    expect(at()).toBe('1 of 80');

    fireEvent.click(screen.getByRole('button', { name: 'Next match' }));
    await waitFor(() => expect(at()).toBe('2 of 80'));
    await waitFor(() => expect(highlights.get(HIGHLIGHT_NAME)!.ranges[0].startContainer.parentElement!.textContent).toBe('CH_0 beta needle'));
    fireEvent.click(screen.getByRole('button', { name: 'Next match' }));
    await waitFor(() => expect(at()).toBe('3 of 80')); // the first match of chapter 1
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }));
    await waitFor(() => expect(at()).toBe('2 of 80'));
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }));
    await waitFor(() => expect(at()).toBe('80 of 80')); // wrapped to the last
    await waitFor(() => expect(mounted()).toContain(39), { timeout: 10000 });
  });

  it('the highlight goes when its chapter is unmounted and comes back when the chapter is mounted again', async () => {
    await openReader();
    await search('needle');
    await waitFor(() => expect(screen.getByText('Whole book indexed')).toBeTruthy(), { timeout: 20000 });
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 5 is here/ })[0]);
    await waitFor(() => expect(highlighted()).toEqual(['needle']));
    expect(mounted()).toContain(5);

    // the reader scrolls far on: chapter 5 leaves the window
    for (let i = 0; i < 60 && mounted().includes(5); i++) {
      scrollY = Math.min(scrollY + 1500, mounted().length * H - VH);
      await act(async () => {
        window.dispatchEvent(new Event('scroll'));
      });
      await settle(4);
    }
    expect(mounted()).not.toContain(5);
    await waitFor(() => expect(highlighted()).toEqual([])); // no mark on text that is not there

    // ... and back: the chapter is mounted again and the mark is on the match again
    for (let i = 0; i < 200 && !mounted().includes(5); i++) {
      scrollY = Math.max(scrollY - 1500, 0);
      await act(async () => {
        window.dispatchEvent(new Event('scroll'));
      });
      await settle(4);
    }
    expect(mounted()).toContain(5);
    await waitFor(() => expect(highlighted()).toEqual(['needle']));
    expect(highlights.get(HIGHLIGHT_NAME)!.ranges[0].startContainer.isConnected).toBe(true);
  });

  it('a new search clears the old highlight; the clear button ends the search', async () => {
    await openReader();
    const box = await search('needle');
    await waitFor(() => expect(document.querySelectorAll('.search-result').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 1 is here/ })[0]);
    await waitFor(() => expect(highlighted()).toEqual(['needle']));
    fireEvent.click(screen.getByRole('button', { name: 'Edit search' }));
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'alpha' } });
    expect(highlighted()).toEqual([]);
    expect(box).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search in this book' }));
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'needle' } });
    await waitFor(() => expect(document.querySelectorAll('.search-result').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 1 is here/ })[0]);
    await waitFor(() => expect(highlighted()).toEqual(['needle']));
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(highlighted()).toEqual([]);
    expect(screen.queryByRole('group', { name: 'Search matches' })).toBeNull();
  });

  it('the Back button closes the sheet first, and the hook is cleared afterwards', async () => {
    const { overlayCloseRef } = await openReader();
    await search('needle');
    expect(overlayCloseRef.current).toBeTypeOf('function');
    act(() => overlayCloseRef.current!());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search in this book' })).toBeNull());
    expect(overlayCloseRef.current).toBeNull();
    // the Contents drawer replaces the sheet rather than stacking on it
    fireEvent.click(screen.getByRole('button', { name: 'Search in this book' }));
    await screen.findByRole('searchbox');
  });

  it('does not change reading position or progress while indexing runs', async () => {
    await openReader();
    const before = { scrollY, range: range() };
    await settle(20);
    expect({ scrollY, range: range() }).toEqual(before);
  });
});

describe('ReaderScreen - searching a PDF', () => {
  it('finds text on pages, labelled by page, and jumps to one', async () => {
    await openReader(pdfFile);
    await search('needle');
    await waitFor(() => expect(screen.getByText('Whole book indexed')).toBeTruthy(), { timeout: 20000 });
    expect(screen.getByText('Page 31')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 30 is here/ })[0]);
    await waitFor(() => expect(mounted()).toContain(30), { timeout: 10000 });
    await waitFor(() => expect(highlighted()).toEqual(['needle']), { timeout: 10000 });
  });

  it('a scanned PDF says it has no text to search, instead of "no results"', async () => {
    fake.scannedPages = true;
    await openReader(pdfFile);
    await search('needle');
    await waitFor(() => expect(screen.getByText(/This PDF has no text to search/)).toBeTruthy(), { timeout: 20000 });
    expect(screen.queryByText('No matches.')).toBeNull();
  });

  it('a page shown rasterized (M2b\'s fallback) is found by its text, and a tap on the result takes the reader to the page, with nothing to mark', async () => {
    fake.mixedPages = true;
    await openReader(pdfFile);
    await search('needle');
    await waitFor(() => expect(screen.getByText('Whole book indexed')).toBeTruthy(), { timeout: 20000 });
    fireEvent.click(screen.getAllByRole('button', { name: /needle number 30 is here/ })[0]);
    await waitFor(() => expect(mounted()).toContain(30), { timeout: 10000 });
    await waitFor(() => expect(scrollY).toBeCloseTo((30 - mounted()[0]) * H, 0), { timeout: 10000 });
    expect(highlighted()).toEqual([]); // no text on the page to mark
    expect(screen.queryByRole('dialog', { name: 'Search in this book' })).toBeNull();
  });
});
