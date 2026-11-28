// Fills a SearchIndex in the background: one chapter or page at a time, starting where the reader is, never while the reader is
// busy scrolling, stopping at once when told to. Each step is small (a chapter or a page); the work between steps is handed
// back to the browser, so reading and scrolling are not held up by it.

import type { SearchIndex } from './searchIndex';

export interface IndexerSource {
  /** The chapter's sanitized HTML (images left out), or null if it cannot be had right now (the book is being reopened). */
  loadHtml(chapter: number): Promise<string | null>;
  /** HTML -> the searchable text (search.ts: htmlToSearchText). Injected so tests need no DOM. */
  toText(html: string): string;
  /** Is this page's HTML a picture standing in for a scanned page (so "no text" is told apart from an empty page)? */
  isPicture?(html: string): boolean;
}

export interface IndexerOptions {
  /** The chapter to start from: chapters are indexed outward from it, forward first, wrapping round the book. */
  startAt?: number;
  /** True while the reader is scrolling or otherwise busy; the indexer waits for it to be false. */
  isBusy?: () => boolean;
  /** Called after each chapter (the UI shows the progress from the index itself; this is for tests and diagnostics). */
  onStep?: (chapter: number) => void;
  /** How long to wait between a failed chapter and the next try, and how many tries a chapter gets. */
  retryDelayMs?: number;
  maxTries?: number;
}

/** The order chapters are indexed in: `startAt`, then forward to the end, then from the beginning up to `startAt`. */
export function indexingOrder(total: number, startAt = 0): number[] {
  const from = Math.min(Math.max(startAt, 0), Math.max(0, total - 1));
  const order: number[] = [];
  for (let i = from; i < total; i++) order.push(i);
  for (let i = 0; i < from; i++) order.push(i);
  return order;
}

/** Resolves when the browser has a moment to spare (or after a while, so it can never wait forever). */
export function idle(timeoutMs = 400): Promise<void> {
  return new Promise((resolve) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === 'function') ric(() => resolve(), { timeout: timeoutMs });
    else setTimeout(resolve, 16);
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Indexes the whole book into `index`. Resolves when it is done or `signal` aborts (never rejects). A chapter that cannot be
 * loaded is tried again a few times (a jump reopens the book underneath the indexer) and then left out.
 */
export async function runIndexer(index: SearchIndex, source: IndexerSource, signal: AbortSignal, options: IndexerOptions = {}): Promise<void> {
  const { isBusy, onStep, retryDelayMs = 400, maxTries = 6 } = options;
  for (const chapter of indexingOrder(index.total, options.startAt)) {
    if (index.has(chapter)) continue;
    for (let attempt = 0; attempt < maxTries; attempt++) {
      if (signal.aborted || !index.canGrow) return;
      // Wait for a quiet moment: not while the reader is scrolling, and when the browser has nothing better to do.
      while (isBusy?.() && !signal.aborted) await sleep(120);
      await idle();
      if (signal.aborted) return;
      try {
        const html = await source.loadHtml(chapter);
        if (signal.aborted) return;
        if (html === null) throw new Error('not available now');
        index.add(chapter, source.toText(html), { pictureOnly: source.isPicture?.(html) ?? false });
        onStep?.(chapter);
        break;
      } catch (error) {
        if (signal.aborted) return;
        if (attempt === maxTries - 1) {
          console.error('[search] could not index chapter', chapter, error);
          break;
        }
        await sleep(retryDelayMs);
      }
    }
  }
}
