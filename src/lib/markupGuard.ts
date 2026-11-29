// Guards for untrusted chapter markup that are cheap to run before it is handed to the browser's HTML parser.
//
// Chromium's parser is quadratic once unclosed elements nest past depth 511: 20,000 unclosed <span>s take a second, 100,000 take 27 s and
// 200,000 did not finish in a minute - on the main thread, so the whole app freezes and Back cannot cancel it. No real book nests anywhere
// near this (a few dozen levels), so a chapter that does is flattened to its text before it is parsed.

/** Elements whose end tag HTML lets an author leave out: an unclosed one does not nest, so it does not count towards depth. */
const OPTIONAL_END = new Set(['p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup', 'caption', 'option', 'optgroup', 'rt', 'rp', 'head', 'body', 'html']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/** Deeper than this is not a book. (Real chapters nest a few dozen levels; the browser itself stops nesting at 512.) */
export const MAX_NESTING_DEPTH = 1500;

const isNameStart = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isNameChar = (c: number) => isNameStart(c) || (c >= 48 && c <= 57) || c === 58 || c === 45;

/**
 * Does this markup nest deeper than `limit` open elements at any point? Counts tags only, in one linear pass (indexOf, no regular
 * expression: a hostile 10 MB chapter of "<a<a<a..." must not be able to make the guard itself the thing that hangs); never builds a tree.
 */
export function exceedsNesting(markup: string, limit = MAX_NESTING_DEPTH): boolean {
  const n = markup.length;
  let depth = 0;
  let gt = -1; // the next '>' at or after the current position, found once and reused
  for (let lt = markup.indexOf('<'); lt >= 0; lt = markup.indexOf('<', lt + 1)) {
    let j = lt + 1;
    const closing = markup.charCodeAt(j) === 47;
    if (closing) j++;
    if (j >= n || !isNameStart(markup.charCodeAt(j))) continue; // a "<" in text, not a tag
    const start = j;
    while (j < n && isNameChar(markup.charCodeAt(j))) j++;
    if (gt < lt) {
      gt = markup.indexOf('>', lt);
      if (gt < 0) return false; // no tag is ever closed again: nothing more to count
    }
    const name = markup.slice(start, j).toLowerCase();
    if (markup.charCodeAt(gt - 1) === 47 || VOID.has(name) || OPTIONAL_END.has(name)) continue;
    if (closing) depth = Math.max(0, depth - 1);
    else if (++depth > limit) return true;
  }
  return false;
}

const PARAGRAPH_CHARS = 4000;

/** The text of some markup as plain `<p>` paragraphs (tags gone, entities kept, nothing nested). */
export function flattenToText(markup: string): string {
  // Only linear patterns (no lazy scans to a closing tag that may never come): script and style text is kept as text, which is harmless.
  const text = markup
    .replace(/<[^>]*>?/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const out: string[] = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(text.length, at + PARAGRAPH_CHARS);
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > at + PARAGRAPH_CHARS / 2) end = space;
    }
    out.push(`<p>${text.slice(at, end).trim()}</p>`);
    at = end;
  }
  return `<body>${out.join('')}</body>`;
}
