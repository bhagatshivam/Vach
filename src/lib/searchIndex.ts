// The in-memory, per-book search index and the results of the current query over it. Memory only (nothing is written
// anywhere); built a chapter or a page at a time (searchIndexer.ts) and searchable from the moment the first one is in.

import { buildMatcher, findMatches, makeSnippet, type Snippet } from './search';

/** The most matches kept for a query, in reading order. The list says so when there are more. */
export const MAX_RESULTS = 300;

/**
 * The most characters of text the index holds (about 24 MB for Latin text, 48 MB for scripts that need two bytes a letter):
 * several times the longest novel, and a ceiling for a pathological book. Indexing stops there and says so.
 */
export const MAX_INDEX_CHARS = 24_000_000;

export interface SearchMatch {
  /** The chapter (EPUB, Word) or page (PDF) index, 0-based: what the reader's jump takes. */
  chapter: number;
  /** Which match of the query this is within the chapter, 0-based - how the page finds it again. */
  occurrence: number;
  snippet: Snippet;
}

export interface IndexProgress {
  /** Chapters / pages whose text is in the index, out of `total`. */
  done: number;
  total: number;
  /** Whole percent, 0..100. */
  percent: number;
  /** Indexing stopped early because the book is bigger than MAX_INDEX_CHARS. */
  truncated: boolean;
  /** Pages indexed that were pictures with no text (a scanned PDF), and how many pages had text. */
  pictureOnly: number;
  withText: number;
}

export interface SearchState {
  query: string;
  /** True once the query is long enough to search. */
  active: boolean;
  /** Matches in reading order, at most MAX_RESULTS. */
  matches: readonly SearchMatch[];
  /** How many matches there are in what is indexed so far (more than matches.length when capped). */
  total: number;
  capped: boolean;
  progress: IndexProgress;
  /**
   * The book has no text to search: every page indexed so far is a picture, and enough of them have been seen to say so
   * (a scanned PDF). Shown instead of "no results".
   */
  noText: boolean;
}

/** Enough picture-only pages, with no page of text among them, to call a PDF scanned (matches the scanned-book notice's window). */
export const NO_TEXT_AFTER_PAGES = 15;

type Listener = () => void;

export class SearchIndex {
  readonly total: number;
  private readonly texts: (string | undefined)[];
  private chars = 0;
  private done = 0;
  private pictureOnly = 0;
  private withText = 0;
  private truncated = false;
  private listeners = new Set<Listener>();

  // The current query and what it found, chapter by chapter (so a chapter indexed later slots into place).
  private query = '';
  private matcher: RegExp | null = null;
  private perChapter = new Map<number, { matches: SearchMatch[]; count: number }>();
  private cached: SearchState | null = null;

  private readonly maxChars: number;

  constructor(total: number, maxChars = MAX_INDEX_CHARS) {
    this.total = total;
    this.maxChars = maxChars;
    this.texts = new Array<string | undefined>(total);
  }

  has(chapter: number): boolean {
    return this.texts[chapter] !== undefined;
  }

  /** Characters of text held. */
  get size(): number {
    return this.chars;
  }

  /** False once the ceiling has been reached: the indexer stops. */
  get canGrow(): boolean {
    return !this.truncated;
  }

  /**
   * Puts one chapter's text in the index and, if a query is active, searches it. `pictureOnly` says the page was a picture
   * with no text (a scanned page). Adding a chapter twice keeps the first.
   */
  add(chapter: number, text: string, options: { pictureOnly?: boolean } = {}): void {
    if (chapter < 0 || chapter >= this.total || this.texts[chapter] !== undefined) return;
    if (this.chars + text.length > this.maxChars) {
      this.truncated = true;
      this.cached = null;
      this.emit();
      return;
    }
    this.texts[chapter] = text;
    this.chars += text.length;
    this.done++;
    if (options.pictureOnly) this.pictureOnly++;
    else if (text.length > 0) this.withText++;
    if (this.matcher) this.scan(chapter);
    this.cached = null;
    this.emit();
  }

  /** The text of an indexed chapter (undefined if it is not in yet). */
  textOf(chapter: number): string | undefined {
    return this.texts[chapter];
  }

  /** Searches for `query` in everything indexed so far (and in each chapter as it arrives). A too-short query clears the results. */
  setQuery(query: string): void {
    this.query = query;
    this.matcher = buildMatcher(query);
    this.perChapter = new Map();
    if (this.matcher) for (let chapter = 0; chapter < this.total; chapter++) if (this.texts[chapter] !== undefined) this.scan(chapter);
    this.cached = null;
    this.emit();
  }

  private scan(chapter: number): void {
    const text = this.texts[chapter]!;
    const { matches, total } = findMatches(text, this.matcher!, MAX_RESULTS);
    if (total === 0) return;
    this.perChapter.set(
      chapter,
      {
        count: total,
        matches: matches.map((m, occurrence) => ({ chapter, occurrence, snippet: makeSnippet(text, m.index, m.length) })),
      },
    );
  }

  progress(): IndexProgress {
    return {
      done: this.done,
      total: this.total,
      percent: this.total === 0 ? 100 : Math.floor((this.done / this.total) * 100),
      truncated: this.truncated,
      pictureOnly: this.pictureOnly,
      withText: this.withText,
    };
  }

  /** The current state, the same object until something changes (so a UI can compare it by identity). */
  state(): SearchState {
    if (this.cached) return this.cached;
    const progress = this.progress();
    const chapters = Array.from(this.perChapter.keys()).sort((a, b) => a - b);
    const matches: SearchMatch[] = [];
    let total = 0;
    for (const chapter of chapters) {
      const entry = this.perChapter.get(chapter)!;
      total += entry.count;
      for (const match of entry.matches) if (matches.length < MAX_RESULTS) matches.push(match);
    }
    // Nothing to search: pages indexed so far are all pictures. Said once there are enough of them to be sure (or the whole book is in).
    const noText = progress.withText === 0 && progress.pictureOnly > 0 && (progress.pictureOnly >= NO_TEXT_AFTER_PAGES || progress.done >= progress.total);
    this.cached = { query: this.query, active: this.matcher !== null, matches, total, capped: total > matches.length, progress, noText };
    return this.cached;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Forgets everything (the book closed). */
  clear(): void {
    this.texts.fill(undefined);
    this.perChapter.clear();
    this.listeners.clear();
    this.chars = 0;
    this.cached = null;
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) listener();
  }
}
