import { describe, expect, it, vi } from 'vitest';
import { MAX_RESULTS, NO_TEXT_AFTER_PAGES, SearchIndex } from './searchIndex';
import { idle, indexingOrder, runIndexer } from './searchIndexer';

describe('SearchIndex', () => {
  it('is searchable as soon as one chapter is in, and says how much is indexed', () => {
    const index = new SearchIndex(10);
    index.add(3, 'The old man and the sea');
    index.setQuery('the sea');
    const state = index.state();
    expect(state.matches.map((m) => [m.chapter, m.occurrence, m.snippet.match])).toEqual([[3, 0, 'the sea']]);
    expect(state.progress).toMatchObject({ done: 1, total: 10, percent: 10, truncated: false });
    expect(state.active).toBe(true);
  });

  it('searches chapters as they arrive, and keeps the results in reading order whatever order they were indexed in', () => {
    const index = new SearchIndex(5);
    index.setQuery('whale');
    index.add(4, 'a whale');
    index.add(1, 'whale whale');
    index.add(2, 'nothing here');
    const matches = index.state().matches;
    expect(matches.map((m) => [m.chapter, m.occurrence])).toEqual([[1, 0], [1, 1], [4, 0]]);
    expect(index.state().total).toBe(3);
  });

  it('numbers the matches within a chapter, which is how the page finds them again', () => {
    const index = new SearchIndex(2);
    index.add(0, 'to be or not to be');
    index.setQuery('be');
    expect(index.state().matches.map((m) => m.occurrence)).toEqual([0, 1]);
  });

  it('caps the list and says how many there really are', () => {
    const index = new SearchIndex(40);
    for (let i = 0; i < 40; i++) index.add(i, 'word '.repeat(50));
    index.setQuery('word');
    const state = index.state();
    expect(state.matches).toHaveLength(MAX_RESULTS);
    expect(state.total).toBe(2000);
    expect(state.capped).toBe(true);
    // the first ones, in reading order
    expect(state.matches[0].chapter).toBe(0);
    expect(state.matches.at(-1)!.chapter).toBe(5);
  });

  it('a query that is too short searches nothing', () => {
    const index = new SearchIndex(1);
    index.add(0, 'a b c');
    index.setQuery('a');
    expect(index.state()).toMatchObject({ active: false, matches: [], total: 0 });
    index.setQuery('');
    expect(index.state().active).toBe(false);
  });

  it('adding a chapter twice keeps the first, and a chapter outside the book is ignored', () => {
    const index = new SearchIndex(2);
    index.add(0, 'first');
    index.add(0, 'second');
    index.add(5, 'out');
    index.add(-1, 'out');
    expect(index.textOf(0)).toBe('first');
    expect(index.progress().done).toBe(1);
  });

  it('stops growing at its memory ceiling and says so', () => {
    const index = new SearchIndex(4, 100);
    index.add(0, 'x'.repeat(60));
    index.add(1, 'y'.repeat(60));
    expect(index.canGrow).toBe(false);
    expect(index.progress()).toMatchObject({ done: 1, truncated: true });
    expect(index.size).toBe(60);
  });

  it('says a PDF has no text once enough pages are all pictures', () => {
    const index = new SearchIndex(300);
    for (let i = 0; i < NO_TEXT_AFTER_PAGES - 1; i++) index.add(i, '', { pictureOnly: true });
    expect(index.state().noText).toBe(false); // not sure yet
    index.add(NO_TEXT_AFTER_PAGES - 1, '', { pictureOnly: true });
    expect(index.state().noText).toBe(true);
  });

  it('a single page of text means it is not a scan, however many pictures there are', () => {
    const index = new SearchIndex(300);
    for (let i = 0; i < 30; i++) index.add(i, '', { pictureOnly: true });
    index.add(30, 'a caption with real text');
    expect(index.state().noText).toBe(false);
  });

  it('a short scanned book is called scanned once it has all been seen', () => {
    const index = new SearchIndex(3);
    for (let i = 0; i < 3; i++) index.add(i, '', { pictureOnly: true });
    expect(index.state().noText).toBe(true);
  });

  it('a blank page is not a picture', () => {
    const index = new SearchIndex(3);
    for (let i = 0; i < 3; i++) index.add(i, '');
    expect(index.state().noText).toBe(false);
  });

  it('tells subscribers when something changed, and the state is the same object until it does', () => {
    const index = new SearchIndex(2);
    const listener = vi.fn();
    index.subscribe(listener);
    const before = index.state();
    expect(index.state()).toBe(before);
    index.add(0, 'text');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(index.state()).not.toBe(before);
  });

  it('forgets everything when cleared', () => {
    const index = new SearchIndex(2);
    index.add(0, 'text');
    index.clear();
    expect(index.size).toBe(0);
    expect(index.textOf(0)).toBeUndefined();
  });
});

describe('indexingOrder', () => {
  it('starts where the reader is, goes forward, then wraps to the start', () => {
    expect(indexingOrder(6, 3)).toEqual([3, 4, 5, 0, 1, 2]);
    expect(indexingOrder(4, 0)).toEqual([0, 1, 2, 3]);
    expect(indexingOrder(4, 99)).toEqual([3, 0, 1, 2]);
    expect(indexingOrder(0)).toEqual([]);
  });
});

describe('runIndexer', () => {
  const source = (texts: string[], delays: Record<number, number> = {}) => ({
    loadHtml: vi.fn(async (chapter: number) => {
      if (delays[chapter]) await new Promise((resolve) => setTimeout(resolve, delays[chapter]));
      return texts[chapter];
    }),
    toText: (html: string) => html.toUpperCase(),
  });

  it('indexes the whole book, nearest the reader first, a chapter at a time', async () => {
    const index = new SearchIndex(5);
    const order: number[] = [];
    await runIndexer(index, source(['a', 'b', 'c', 'd', 'e']), new AbortController().signal, { startAt: 2, onStep: (c) => order.push(c) });
    expect(order).toEqual([2, 3, 4, 0, 1]);
    expect(index.progress()).toMatchObject({ done: 5, percent: 100 });
    expect(index.textOf(2)).toBe('C');
  });

  it('can be cancelled at any moment, and then does no more work', async () => {
    const index = new SearchIndex(50);
    const controller = new AbortController();
    const src = source(Array.from({ length: 50 }, (_, i) => `chapter ${i}`));
    let steps = 0;
    const done = runIndexer(index, src, controller.signal, {
      onStep: () => {
        if (++steps === 3) controller.abort();
      },
    });
    await done;
    expect(index.progress().done).toBe(3);
    const calls = src.loadHtml.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(src.loadHtml.mock.calls.length).toBe(calls);
  });

  it('a chapter that comes back after the signal is not added', async () => {
    const index = new SearchIndex(2);
    const controller = new AbortController();
    const src = source(['slow', 'fast'], { 0: 30 });
    const done = runIndexer(index, src, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    await done;
    expect(index.has(0)).toBe(false);
  });

  it('waits while the reader is busy (scrolling) and carries on when it is not', async () => {
    const index = new SearchIndex(3);
    let busy = true;
    const src = source(['a', 'b', 'c']);
    const done = runIndexer(index, src, new AbortController().signal, { isBusy: () => busy });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(src.loadHtml).not.toHaveBeenCalled();
    busy = false;
    await done;
    expect(index.progress().done).toBe(3);
  });

  it('tries a chapter again when the book is not there for a moment (a jump reopens it), then moves on if it never comes', async () => {
    const index = new SearchIndex(2);
    let attempts = 0;
    const src = {
      loadHtml: vi.fn(async (chapter: number) => {
        if (chapter === 0 && attempts++ < 2) return null; // the book is being reopened
        if (chapter === 1) throw new Error('unreadable');
        return 'text';
      }),
      toText: (html: string) => html,
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runIndexer(index, src, new AbortController().signal, { retryDelayMs: 1, maxTries: 4 });
    expect(index.has(0)).toBe(true);
    expect(index.has(1)).toBe(false);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('flags pages that are pictures', async () => {
    const index = new SearchIndex(2);
    await runIndexer(index, { loadHtml: async (i) => (i === 0 ? '<figure class="pdf-page"></figure>' : '<p>text</p>'), toText: (h) => (h.includes('pdf-page') ? '' : 'text'), isPicture: (h) => h.includes('pdf-page') }, new AbortController().signal);
    expect(index.progress()).toMatchObject({ pictureOnly: 1, withText: 1 });
  });

  it('stops when the index is full', async () => {
    const index = new SearchIndex(5, 10);
    const src = source(['abcdefgh', 'abcdefgh', 'x', 'y', 'z']);
    await runIndexer(index, src, new AbortController().signal);
    expect(index.canGrow).toBe(false);
    expect(index.progress().done).toBe(1);
  });

  it('idle() resolves even where there is no requestIdleCallback', async () => {
    await expect(idle(10)).resolves.toBeUndefined();
  });
});
