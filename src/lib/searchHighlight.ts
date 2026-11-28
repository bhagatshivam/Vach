// Finding a search match in the page and marking it, without touching the book's text.
//
// A match is named by (chapter, occurrence): which match of the query it is within the chapter. The page finds it again with
// the SAME text builder and matcher the index used (search.ts), over the chapter's real DOM, so the k-th match there is the
// k-th match in the index - and turns it into a Range. A Range is a pair of positions; it changes nothing in the DOM (no text
// node is split, wrapped or edited), so saved positions, the reading anchor, table adaptation and the lightbox cannot notice it.
//
// Marking uses the CSS Custom Highlight API where the WebView has it (Chrome 105+): the browser paints the Range itself, no
// element is added, and it follows the text through scrolling and reflow for free. Where it does not, an overlay of absolutely
// positioned boxes laid over the Range's rectangles does the same job (and is re-laid when the page's size changes).

import { buildMatcher, buildText } from './search';

/** A name for the highlight; the CSS in search.css styles `::highlight(vach-search)`. */
export const HIGHLIGHT_NAME = 'vach-search';

/** Does this WebView have the CSS Custom Highlight API? (`CSS.highlights` and the `Highlight` class.) */
export function supportsHighlightApi(): boolean {
  const g = globalThis as { CSS?: { highlights?: unknown }; Highlight?: unknown };
  return typeof g.CSS === 'object' && g.CSS !== null && 'highlights' in g.CSS && typeof g.Highlight === 'function';
}

/**
 * The Range of the `occurrence`-th match of `query` in a mounted chapter element, or null if there is not one (the chapter is
 * not the one that was indexed, the query is too short, or the occurrence is past the last match).
 */
export function locateMatch(chapter: Element, query: string, occurrence: number): Range | null {
  const matcher = buildMatcher(query);
  if (!matcher) return null;
  const { text, map } = buildText(chapter, { map: true });
  if (!map) return null;
  matcher.lastIndex = 0;
  let seen = 0;
  for (let found = matcher.exec(text); found; found = matcher.exec(text)) {
    if (found[0].length === 0) {
      matcher.lastIndex++;
      continue;
    }
    if (seen++ !== occurrence) continue;
    const first = found.index;
    const last = found.index + found[0].length - 1;
    const startNode = map.node[first];
    const endNode = map.node[last];
    if (startNode < 0 || endNode < 0) return null;
    const range = chapter.ownerDocument.createRange();
    range.setStart(map.nodes[startNode], map.start[first]);
    range.setEnd(map.nodes[endNode], map.end[last]);
    return range;
  }
  return null;
}

/** Paints one Range as the current search match, and takes it away again. */
export class MatchPainter {
  private overlay: HTMLElement | null = null;
  private range: Range | null = null;
  private observer: ResizeObserver | null = null;
  private readonly host: Document;
  private readonly useApi: boolean;
  private readonly onResize = () => this.layOverlay();

  constructor(host: Document = document, useApi: boolean = supportsHighlightApi()) {
    this.host = host;
    this.useApi = useApi;
  }

  /** True when the Highlight API is what is painting (otherwise the overlay is). */
  get usingHighlightApi(): boolean {
    return this.useApi;
  }

  show(range: Range): void {
    this.clear();
    this.range = range;
    if (this.useApi) {
      const registry = (globalThis as unknown as { CSS: { highlights: Map<string, unknown> } }).CSS.highlights;
      const HighlightClass = (globalThis as unknown as { Highlight: new (...ranges: Range[]) => unknown }).Highlight;
      registry.set(HIGHLIGHT_NAME, new HighlightClass(range));
      return;
    }
    const overlay = this.host.createElement('div');
    overlay.className = 'search-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    this.host.body.appendChild(overlay);
    this.overlay = overlay;
    this.layOverlay();
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.onResize);
      this.observer.observe(this.host.body);
    }
    window.addEventListener('resize', this.onResize);
  }

  /** The Range is the same text but the layout may have moved (a table was adapted, a picture loaded): lay it again. */
  refresh(): void {
    if (!this.useApi) this.layOverlay();
  }

  clear(): void {
    if (this.useApi) {
      (globalThis as unknown as { CSS: { highlights: Map<string, unknown> } }).CSS.highlights.delete(HIGHLIGHT_NAME);
    }
    this.overlay?.remove();
    this.overlay = null;
    this.observer?.disconnect();
    this.observer = null;
    window.removeEventListener('resize', this.onResize);
    this.range = null;
  }

  private layOverlay(): void {
    const overlay = this.overlay;
    const range = this.range;
    if (!overlay || !range) return;
    overlay.textContent = '';
    const rects = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
    for (const rect of rects) {
      if (rect.width === 0 || rect.height === 0) continue;
      const box = this.host.createElement('span');
      box.className = 'search-overlay-box';
      box.style.left = `${rect.left + window.scrollX}px`;
      box.style.top = `${rect.top + window.scrollY}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      overlay.appendChild(box);
    }
  }
}
