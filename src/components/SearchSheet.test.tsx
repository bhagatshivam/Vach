import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SearchSheet from './SearchSheet';
import { MAX_RESULTS, SearchIndex, type SearchState } from '../lib/searchIndex';

afterEach(cleanup);

function stateFor(index: SearchIndex, query: string): SearchState {
  index.setQuery(query);
  return index.state();
}

function mount(state: SearchState, query = 'x', extra: Partial<Parameters<typeof SearchSheet>[0]> = {}) {
  const onSelect = vi.fn();
  const props = { query, state, labelFor: (c: number) => `Chapter ${c + 1}`, unit: 'chapters' as const, onQueryChange: vi.fn(), onSelect, onClose: vi.fn(), themeStyle: { background: '#fff', color: '#000' }, ...extra };
  const view = render(<SearchSheet {...props} />);
  return { ...view, props: { ...props, onSelect } };
}

describe('SearchSheet', () => {
  it('groups matches under their chapter and shows each as a snippet with the match marked', () => {
    const index = new SearchIndex(5);
    index.add(0, 'Call me Ishmael. Some years ago, never mind how long precisely.');
    index.add(3, 'The whale, the whale! Ahab said.');
    const state = stateFor(index, 'whale');
    const { container } = mount(state, 'whale', { labelFor: (c) => (c === 3 ? 'Moby Dick' : `Chapter ${c + 1}`) });
    expect(screen.getByText('Moby Dick')).toBeTruthy();
    const hits = container.querySelectorAll('mark.search-hit');
    expect(Array.from(hits).map((h) => h.textContent)).toEqual(['whale', 'whale']);
    expect(container.querySelectorAll('.search-group')).toHaveLength(1);
    expect(screen.getByText(/^2 matches/)).toBeTruthy();
  });

  it('shows what is in the book as text, never as markup', () => {
    const index = new SearchIndex(1);
    index.add(0, 'before <img src=x onerror="window.pwned=1"> <b>bold</b> after <script>window.pwned=2</script>');
    const { container } = mount(stateFor(index, 'bold'), 'bold');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelectorAll('.search-result b')).toHaveLength(0);
    expect(container.querySelector('.search-result')!.textContent).toContain('<b>bold</b>');
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it('tapping a match hands it back with its place in the list', () => {
    const index = new SearchIndex(3);
    index.add(0, 'cat dog');
    index.add(2, 'dog cat dog');
    const { props } = mount(stateFor(index, 'dog'), 'dog');
    const buttons = screen.getAllByRole('button', { name: /dog/ });
    fireEvent.click(buttons[1]);
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(props.onSelect.mock.calls[0][0]).toMatchObject({ chapter: 2, occurrence: 0 });
    expect(props.onSelect.mock.calls[0][1]).toBe(1);
  });

  it('says how much is indexed while indexing, with a bar, and that it is done when it is', () => {
    const index = new SearchIndex(4);
    index.add(0, 'hello world');
    const partial = mount(stateFor(index, 'hello'), 'hello');
    expect(screen.getByText('Indexed 25%')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect(screen.getByText(/so far/)).toBeTruthy();
    partial.unmount();
    for (let i = 1; i < 4; i++) index.add(i, 'more text');
    mount(index.state(), 'hello');
    expect(screen.getByText('Whole book indexed')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('a search with no matches says so, and says more may come while indexing is not done', () => {
    const index = new SearchIndex(4);
    index.add(0, 'nothing relevant');
    const partial = mount(stateFor(index, 'zebra'), 'zebra');
    expect(screen.getByText(/No matches yet in the part of the book indexed so far \(25%\)/)).toBeTruthy();
    partial.unmount();
    for (let i = 1; i < 4; i++) index.add(i, 'text');
    mount(stateFor(index, 'zebra'), 'zebra');
    expect(screen.getByText('No matches.')).toBeTruthy();
  });

  it('says plainly that a scanned PDF has no text, instead of "no results"', () => {
    const index = new SearchIndex(300);
    for (let i = 0; i < 15; i++) index.add(i, '', { pictureOnly: true });
    mount(stateFor(index, 'anything'), 'anything', { unit: 'pages' });
    expect(screen.getByText(/This PDF has no text to search: its pages are pictures/)).toBeTruthy();
    expect(screen.queryByText('No matches.')).toBeNull();
    expect(screen.queryByText(/No matches yet/)).toBeNull();
  });

  it('says how many characters a query needs, and what to do on an empty one', () => {
    const index = new SearchIndex(1);
    index.add(0, 'text');
    const short = mount(stateFor(index, 'a'), 'a');
    expect(screen.getByText('Type at least 2 characters.')).toBeTruthy();
    short.unmount();
    mount(stateFor(index, ''), '');
    expect(screen.getByText('Search for a word or a phrase in this book.')).toBeTruthy();
  });

  it('says "showing first N of M" when the list is capped', () => {
    const index = new SearchIndex(40);
    for (let i = 0; i < 40; i++) index.add(i, 'word '.repeat(50));
    mount(stateFor(index, 'word'), 'word');
    expect(screen.getByText(`Showing first ${MAX_RESULTS} of 2,000 matches`)).toBeTruthy();
  });

  it('tells a book too large to index fully', () => {
    const index = new SearchIndex(4, 10);
    index.add(0, 'abcdefgh');
    index.add(1, 'abcdefgh');
    mount(stateFor(index, 'abcd'), 'abcd');
    expect(screen.getByText(/too large to search all of/)).toBeTruthy();
  });

  it('typing reports the query; Escape, the close button and the backdrop close it', () => {
    const index = new SearchIndex(1);
    const { props, container } = mount(stateFor(index, ''), '');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hello' } });
    expect(props.onQueryChange).toHaveBeenCalledWith('hello');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    fireEvent.click(container.querySelector('.search-backdrop')!);
    expect(props.onClose).toHaveBeenCalledTimes(3);
  });

  it('puts the cursor in the box, and is a dialog', () => {
    const index = new SearchIndex(1);
    mount(stateFor(index, ''), '');
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
    expect(screen.getByRole('dialog', { name: 'Search in this book' })).toBeTruthy();
  });

  it('uses the reader theme', () => {
    const index = new SearchIndex(1);
    const { container } = mount(stateFor(index, ''), '', { themeStyle: { background: 'rgb(18, 18, 18)', color: 'rgb(230, 230, 230)' } });
    expect((container.querySelector('.search-sheet') as HTMLElement).style.background).toBe('rgb(18, 18, 18)');
  });
});
