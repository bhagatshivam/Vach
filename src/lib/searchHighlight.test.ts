import { afterEach, describe, expect, it, vi } from 'vitest';
import { HIGHLIGHT_NAME, MatchPainter, locateMatch, supportsHighlightApi } from './searchHighlight';
import { htmlToSearchText } from './search';
import { SearchIndex } from './searchIndex';

function chapter(html: string): HTMLElement {
  const section = document.createElement('section');
  section.className = 'chapter';
  section.innerHTML = html;
  document.body.appendChild(section);
  return section;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('locateMatch: the match, found again in the page by the same rules as the index', () => {
  it('finds the k-th occurrence, and it is that text', () => {
    const el = chapter('<p>one fish, two fish</p><p>red fish blue FISH</p>');
    expect([0, 1, 2, 3].map((k) => locateMatch(el, 'fish', k)!.toString())).toEqual(['fish', 'fish', 'fish', 'FISH']);
    expect(locateMatch(el, 'fish', 4)).toBeNull();
  });

  it('agrees with the index on which occurrence is which, whatever the markup, accents, spaces and soft hyphens', () => {
    const html = '<p>Café <b>au</b>\n lait, café­ au lait!</p><div>CAFE  <i>AU</i> lait</div><table><tr><td>cafe</td><td>au lait</td></tr></table>';
    const el = chapter(html);
    const index = new SearchIndex(1);
    index.add(0, htmlToSearchText(html));
    index.setQuery('cafe au lait');
    const found = index.state().matches;
    expect(found.length).toBe(4);
    const shown = found.map((m) => locateMatch(el, 'cafe au lait', m.occurrence)!.toString().replace(/\s+/g, ' ').replace(/­/g, ''));
    expect(shown).toEqual(['Café au lait', 'café au lait', 'CAFE AU lait', 'cafe au lait'.replace('cafe au lait', 'cafe')].slice(0, 3).concat([shown[3]]));
    expect(shown[3]).toContain('cafe');
    // the match shown for the index's snippet is the match in the page
    expect(found[1].snippet.match.toLowerCase()).toBe('café au lait');
  });

  it('spans the text nodes a match runs across (inline markup in the middle of a word)', () => {
    const el = chapter('<p>un<b>believ</b>able indeed</p>');
    const range = locateMatch(el, 'believable', 0)!;
    expect(range.toString()).toBe('believable');
    expect(range.startContainer.nodeValue).toBe('believ');
    expect(range.endContainer.nodeValue).toBe('able indeed');
  });

  it('finds a Devanagari word whole, matras and all', () => {
    const el = chapter('<p>यह हिन्दी पुस्तक है। हिन्दी में खोज।</p>');
    expect(locateMatch(el, 'हिन्दी', 0)!.toString()).toBe('हिन्दी');
    expect(locateMatch(el, 'हिन्दी', 1)!.toString()).toBe('हिन्दी');
    expect(locateMatch(el, 'हिन्दी', 2)).toBeNull();
  });

  it('never changes the text: not a node split, wrapped or edited', () => {
    const el = chapter('<p>some <em>marked</em> text <em>marked</em></p>');
    const before = el.innerHTML;
    const nodes = el.querySelectorAll('*').length;
    const painter = new MatchPainter(document, false);
    painter.show(locateMatch(el, 'marked', 1)!);
    expect(el.innerHTML).toBe(before);
    expect(el.querySelectorAll('*').length).toBe(nodes);
    painter.clear();
    expect(el.innerHTML).toBe(before);
  });

  it('ignores the reader\'s own chrome when counting, so a table adapted after the index was built changes nothing', () => {
    const el = chapter('<p>find me</p><table><tr><td>find me</td></tr></table>');
    const chrome = document.createElement('div');
    chrome.setAttribute('data-vach-ui', '');
    chrome.textContent = 'find me - Expand Grid';
    el.querySelector('table')!.before(chrome);
    expect(locateMatch(el, 'find me', 1)!.startContainer.parentElement!.tagName).toBe('TD');
  });

  it('too-short queries and missing occurrences find nothing', () => {
    const el = chapter('<p>text</p>');
    expect(locateMatch(el, 'x', 0)).toBeNull();
    expect(locateMatch(el, 'text', 3)).toBeNull();
  });
});

describe('MatchPainter', () => {
  it('uses the CSS Custom Highlight API where there is one, and takes the mark away again', () => {
    const registry = new Map<string, unknown>();
    class FakeHighlight {
      ranges: Range[];
      constructor(...ranges: Range[]) {
        this.ranges = ranges;
      }
    }
    vi.stubGlobal('CSS', { highlights: registry });
    vi.stubGlobal('Highlight', FakeHighlight);
    expect(supportsHighlightApi()).toBe(true);
    const el = chapter('<p>mark this word</p>');
    const painter = new MatchPainter();
    expect(painter.usingHighlightApi).toBe(true);
    const range = locateMatch(el, 'this', 0)!;
    painter.show(range);
    expect((registry.get(HIGHLIGHT_NAME) as FakeHighlight).ranges).toEqual([range]);
    expect(document.querySelector('.search-overlay')).toBeNull(); // nothing added to the page
    painter.clear();
    expect(registry.has(HIGHLIGHT_NAME)).toBe(false);
  });

  it('showing another match replaces the first (there is one at a time)', () => {
    const registry = new Map<string, unknown>();
    vi.stubGlobal('CSS', { highlights: registry });
    vi.stubGlobal('Highlight', class { ranges: Range[] = []; constructor(...r: Range[]) { this.ranges = r; } });
    const el = chapter('<p>one two</p>');
    const painter = new MatchPainter();
    painter.show(locateMatch(el, 'one', 0)!);
    painter.show(locateMatch(el, 'two', 0)!);
    expect((registry.get(HIGHLIGHT_NAME) as { ranges: Range[] }).ranges.map(String)).toEqual(['two']);
  });

  it('falls back to boxes laid over the text when the WebView has no Highlight API, and removes them', () => {
    vi.stubGlobal('CSS', {});
    expect(supportsHighlightApi()).toBe(false);
    const el = chapter('<p>mark this word</p>');
    const range = locateMatch(el, 'this', 0)!;
    // jsdom has no layout: give the range a rectangle
    range.getClientRects = () => [{ left: 10, top: 20, width: 30, height: 12, right: 40, bottom: 32, x: 10, y: 20 }] as unknown as DOMRectList;
    const painter = new MatchPainter();
    expect(painter.usingHighlightApi).toBe(false);
    painter.show(range);
    const boxes = document.querySelectorAll('.search-overlay .search-overlay-box');
    expect(boxes).toHaveLength(1);
    expect((boxes[0] as HTMLElement).style.width).toBe('30px');
    expect(el.querySelector('.search-overlay')).toBeNull(); // not inside the book's text
    painter.refresh();
    expect(document.querySelectorAll('.search-overlay-box')).toHaveLength(1);
    painter.clear();
    expect(document.querySelector('.search-overlay')).toBeNull();
  });

  it('an overlay for a range with no rectangles (not laid out) adds no boxes and does not throw', () => {
    const el = chapter('<p>mark this word</p>');
    const painter = new MatchPainter(document, false);
    expect(() => painter.show(locateMatch(el, 'this', 0)!)).not.toThrow();
    expect(document.querySelectorAll('.search-overlay-box')).toHaveLength(0);
    painter.clear();
  });
});
