import { useEffect, useRef, type CSSProperties } from 'react';
import type { SearchMatch, SearchState } from '../lib/searchIndex';
import { MAX_RESULTS } from '../lib/searchIndex';
import { MIN_QUERY_LENGTH } from '../lib/search';
import '../search.css';

// The search sheet: a bottom sheet over the reader with the query box, how much of the book has been indexed, and the matches
// grouped by chapter (or page) with a short snippet each. Tapping a match closes the sheet and takes the reader there.
// Everything shown from the book is rendered as TEXT by React - a snippet is three strings, never HTML.

interface SearchSheetProps {
  query: string;
  state: SearchState;
  /** "Chapter Four", "Section 3", "Page 12": the heading a group of matches sits under. */
  labelFor: (chapter: number) => string;
  /** What a book of this kind is called in the empty-state messages: "chapters" or "pages". */
  unit: 'chapters' | 'pages';
  onQueryChange: (query: string) => void;
  onSelect: (match: SearchMatch, position: number) => void;
  onClose: () => void;
  themeStyle: CSSProperties;
}

export default function SearchSheet({ query, state, labelFor, unit, onQueryChange, onSelect, onClose, themeStyle }: SearchSheetProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { progress } = state;

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const indexing = progress.done < progress.total && !progress.truncated;
  const trimmed = query.trim();
  const tooShort = trimmed.length > 0 && !state.active;

  let message: string | null = null;
  if (state.noText) {
    message = 'This PDF has no text to search: its pages are pictures (a scan). Searching needs a PDF with real text.';
  } else if (tooShort) {
    message = `Type at least ${MIN_QUERY_LENGTH} characters.`;
  } else if (state.active && state.matches.length === 0) {
    message = indexing
      ? `No matches yet in the part of the book indexed so far (${progress.percent}%). More may turn up as it goes on.`
      : progress.truncated
        ? 'No matches in the part of this very large book that could be searched.'
        : 'No matches.';
  } else if (!state.active) {
    message = 'Search for a word or a phrase in this book.';
  }

  const groups: Array<{ chapter: number; items: Array<{ match: SearchMatch; position: number }> }> = [];
  state.matches.forEach((match, position) => {
    const last = groups[groups.length - 1];
    if (last && last.chapter === match.chapter) last.items.push({ match, position });
    else groups.push({ chapter: match.chapter, items: [{ match, position }] });
  });

  return (
    <div className="search-overlay-root" role="dialog" aria-modal="true" aria-label="Search in this book">
      <div className="search-backdrop" onClick={onClose} />
      <section className="search-sheet" style={themeStyle}>
        <header className="search-header">
          <input
            ref={inputRef}
            className="search-input"
            type="search"
            value={query}
            placeholder="Search in this book"
            aria-label="Search in this book"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => onQueryChange(event.target.value)}
          />
          <button type="button" className="search-close" aria-label="Close search" onClick={onClose}>
            &times;
          </button>
        </header>

        <div className="search-status" role="status">
          <span className="search-indexed">
            {indexing ? `Indexed ${progress.percent}%` : progress.truncated ? `Indexed ${progress.percent}% (too large to search all of)` : 'Whole book indexed'}
          </span>
          {state.active && state.matches.length > 0 && (
            <span className="search-count">
              {state.capped ? `Showing first ${MAX_RESULTS.toLocaleString('en-US')} of ${state.total.toLocaleString('en-US')} matches` : `${state.total.toLocaleString('en-US')} ${state.total === 1 ? 'match' : 'matches'}`}
              {indexing ? ' so far' : ''}
            </span>
          )}
        </div>
        {indexing && (
          <div className="search-bar" role="progressbar" aria-label={`Indexed ${unit}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
            <div className="search-bar-fill" style={{ width: `${progress.percent}%` }} />
          </div>
        )}

        <div className="search-results">
          {message && <p className="search-message">{message}</p>}
          {groups.map((group) => (
            <div key={group.chapter} className="search-group">
              <h3 className="search-group-title">{labelFor(group.chapter)}</h3>
              <ul className="search-list">
                {group.items.map(({ match, position }) => (
                  <li key={`${match.chapter}:${match.occurrence}`}>
                    <button type="button" className="search-result" onClick={() => onSelect(match, position)}>
                      {match.snippet.cutBefore && '… '}
                      {match.snippet.before}
                      <mark className="search-hit">{match.snippet.match}</mark>
                      {match.snippet.after}
                      {match.snippet.cutAfter && ' …'}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
