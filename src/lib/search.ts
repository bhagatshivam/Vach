// In-book search: turning a chapter's DOM into searchable plain text, turning a query into a matcher, and cutting snippets.
// Pure functions over the DOM and strings - no React, no index state (searchIndex.ts holds that).
//
// ONE text builder serves two jobs, which is what makes a result findable again in the page:
//   - indexing: buildText(parse(sanitizedHtml)) -> the string a chapter is searched in;
//   - highlighting: buildText(mountedChapterElement, { map: true }) -> the same string plus where every character of it
//     lives in the real text nodes, so the k-th match in the index is the k-th match here, to the character.
//
// Matching rules, all decided here:
//   - case-insensitive (the regex's own `iu` flags, which know every script's case);
//   - Latin accents are folded, and only Latin ones: a query letter matches every accented form of it and vice versa
//     (cafe / café / CAFÉ). Nothing else is stripped: combining marks and matras (Devanagari, Arabic, Hebrew, Thai...) are
//     part of the text and of the query, which is only NFC-normalized;
//   - whitespace is one thing: any run of spaces, tabs, newlines, no-break spaces and the like - in the text, in the query,
//     and across paragraph, list and table-cell boundaries - is a single space; soft hyphens are not there at all.

import { READER_UI_ATTRIBUTE } from './readerAnchor';

/** A query shorter than this (in characters, after trimming) is not searched. */
export const MIN_QUERY_LENGTH = 2;

// ---------------------------------------------------------------------------
// Text of a chapter
// ---------------------------------------------------------------------------

/** Elements that break the flow of text: a word cannot run across them, whatever the source markup between them was. */
const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'BR', 'CAPTION', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE',
  'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE',
  'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);

/** Elements whose text is not the book's text. */
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);

const SOFT_HYPHEN = '­';
const SPACE_RUN = /\s+/g;
const WHITESPACE_CHAR = /\s/;

/** Where each character of the text is: which text node, and which part of it. Offsets are UTF-16 units into `node.data`. */
export interface TextMap {
  nodes: Text[];
  /** For character i of the text: the index into `nodes`, or -1 for a space that stands for a block boundary. */
  node: Int32Array;
  /** The source range the character came from. A space standing for a run of whitespace covers the run's first character. */
  start: Int32Array;
  end: Int32Array;
}

export interface BuiltText {
  text: string;
  map?: TextMap;
}

interface Builder {
  out: string[];
  length: number;
  lastSpace: boolean;
  nodes: Text[];
  node: number[] | null;
  start: number[] | null;
  end: number[] | null;
}

function pushChar(b: Builder, ch: string, nodeIndex: number, start: number, end: number): void {
  b.out.push(ch);
  b.length += ch.length;
  if (b.node) {
    for (let k = 0; k < ch.length; k++) {
      b.node.push(nodeIndex);
      b.start!.push(start);
      b.end!.push(end);
    }
  }
}

function pushSpace(b: Builder, nodeIndex: number, start: number, end: number): void {
  if (b.lastSpace || b.length === 0) return;
  b.lastSpace = true;
  pushChar(b, ' ', nodeIndex, start, end);
}

function appendTextNode(b: Builder, textNode: Text): void {
  const source = textNode.data;
  if (!source) return;
  const normalized = source.normalize('NFC');

  if (!b.node) {
    // Index path: no map is wanted, so work on whole strings. (Same result as the mapped path below - a test pins it.)
    const cleaned = normalized.includes(SOFT_HYPHEN) ? normalized.split(SOFT_HYPHEN).join('') : normalized;
    if (!cleaned) return;
    const collapsed = cleaned.replace(SPACE_RUN, ' ');
    let piece = collapsed;
    if (b.lastSpace && piece.startsWith(' ')) piece = piece.slice(1);
    else if (b.length === 0 && piece.startsWith(' ')) piece = piece.slice(1);
    if (!piece) return;
    b.out.push(piece);
    b.length += piece.length;
    b.lastSpace = piece.endsWith(' ');
    return;
  }

  const nodeIndex = b.nodes.push(textNode) - 1;
  // Text that composes under NFC is rare (decomposed accents, conjoining jamo); each of its characters is then known to
  // come from the node as a whole rather than from a precise place in it.
  const exact = normalized === source;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === SOFT_HYPHEN) continue;
    const start = exact ? i : 0;
    const end = exact ? i + 1 : source.length;
    if (WHITESPACE_CHAR.test(ch)) {
      // A run of whitespace is one space that covers the run (so a match that ends before it never reaches into it).
      let j = i + 1;
      while (j < normalized.length && (WHITESPACE_CHAR.test(normalized[j]) || normalized[j] === SOFT_HYPHEN)) j++;
      pushSpace(b, nodeIndex, start, exact ? j : source.length);
      i = j - 1;
    } else {
      pushChar(b, ch, nodeIndex, start, end);
      b.lastSpace = false;
    }
  }
}

function walk(b: Builder, parent: Node): void {
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3) {
      appendTextNode(b, child as Text);
    } else if (child.nodeType === 1) {
      const el = child as Element;
      if (SKIP_TAGS.has(el.tagName) || el.hasAttribute(READER_UI_ATTRIBUTE)) continue;
      const block = BLOCK_TAGS.has(el.tagName);
      if (block) pushSpace(b, -1, 0, 0);
      walk(b, el);
      if (block) pushSpace(b, -1, 0, 0);
    }
  }
}

/**
 * The searchable text of everything under `root` (not including `root`'s own boundaries): NFC, whitespace runs and block
 * boundaries as single spaces, soft hyphens gone, reader chrome (data-vach-ui) and scripts left out. With `map`, also where
 * each character came from.
 */
export function buildText(root: Node, options: { map?: boolean } = {}): BuiltText {
  const b: Builder = { out: [], length: 0, lastSpace: false, nodes: [], node: options.map ? [] : null, start: options.map ? [] : null, end: options.map ? [] : null };
  walk(b, root);
  let text = b.out.join('');
  // A trailing boundary space is not text. (Only ever one: spaces collapse.)
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    b.node?.pop();
    b.start?.pop();
    b.end?.pop();
  }
  if (!options.map) return { text };
  return { text, map: { nodes: b.nodes, node: Int32Array.from(b.node!), start: Int32Array.from(b.start!), end: Int32Array.from(b.end!) } };
}

/** The searchable text of sanitized chapter HTML, for the index. */
export function htmlToSearchText(html: string): string {
  if (!html) return '';
  return buildText(new DOMParser().parseFromString(html, 'text/html').body).text;
}

// ---------------------------------------------------------------------------
// The query
// ---------------------------------------------------------------------------

// Latin letters that have no decomposition but are, to a reader, the plain letter with a stroke.
const EXTRA_FOLDS: Record<string, string> = { ø: 'o', Ø: 'o', ł: 'l', Ł: 'l', đ: 'd', Đ: 'd', ð: 'd', Ð: 'd', ħ: 'h', Ħ: 'h', ı: 'i', ŧ: 't', Ŧ: 't' };

/** The ASCII letter a Latin letter folds to, or null (not a Latin letter with a diacritic, or not a Latin letter at all). */
export function foldLatinLetter(ch: string): string | null {
  const extra = EXTRA_FOLDS[ch];
  if (extra) return extra;
  const code = ch.codePointAt(0)!;
  // Latin-1 Supplement letters, Latin Extended-A/B, Latin Extended Additional: where the accented Latin letters are.
  if (!((code >= 0xc0 && code <= 0x24f) || (code >= 0x1e00 && code <= 0x1eff))) return null;
  const decomposed = ch.normalize('NFD');
  if (decomposed.length < 2) return null;
  const base = decomposed[0];
  if (!/[A-Za-z]/.test(base)) return null;
  // Only a base letter with combining marks: anything else (a ligature, a compatibility form) is left alone.
  if (!/^[̀-ͯ]+$/.test(decomposed.slice(1))) return null;
  return base.toLowerCase();
}

let foldClasses: Map<string, string> | null = null;

/** For each ASCII letter (lower case), every Latin letter that folds to it, in both cases, as the inside of a [] class. */
function accentClasses(): Map<string, string> {
  if (foldClasses) return foldClasses;
  const classes = new Map<string, string>();
  for (let c = 0; c < 26; c++) {
    const lower = String.fromCharCode(97 + c);
    classes.set(lower, lower + lower.toUpperCase());
  }
  const add = (cp: number) => {
    const ch = String.fromCodePoint(cp);
    const base = foldLatinLetter(ch);
    if (base) classes.set(base, (classes.get(base) ?? '') + ch);
  };
  for (let cp = 0xc0; cp <= 0x24f; cp++) add(cp);
  for (let cp = 0x1e00; cp <= 0x1eff; cp++) add(cp);
  for (const ch of Object.keys(EXTRA_FOLDS)) {
    const base = EXTRA_FOLDS[ch];
    if (!classes.get(base)?.includes(ch)) classes.set(base, (classes.get(base) ?? '') + ch);
  }
  foldClasses = classes;
  return classes;
}

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\/]/g;
const escapeForRegex = (s: string) => s.replace(REGEX_SPECIAL, '\\$&');

/** What a query is searched as: its normalized text (what is shown back to the reader), or null if it is too short to search. */
export function normalizeQuery(query: string): string | null {
  const text = query.normalize('NFC').split(SOFT_HYPHEN).join('').replace(SPACE_RUN, ' ').trim();
  return Array.from(text).length >= MIN_QUERY_LENGTH ? text : null;
}

/** A global, case-insensitive matcher for the query, accent-folding Latin letters only. Null when the query is too short. */
export function buildMatcher(query: string): RegExp | null {
  const text = normalizeQuery(query);
  if (!text) return null;
  const classes = accentClasses();
  let pattern = '';
  for (const ch of text) {
    const base = foldLatinLetter(ch) ?? (/[A-Za-z]/.test(ch) ? ch.toLowerCase() : null);
    const group = base ? classes.get(base) : undefined;
    pattern += group ? `[${escapeForRegex(group)}]` : escapeForRegex(ch);
  }
  return new RegExp(pattern, 'giu');
}

// ---------------------------------------------------------------------------
// Matches and snippets
// ---------------------------------------------------------------------------

export interface RawMatch {
  /** Where the match starts in the chapter's text, and how long it is. */
  index: number;
  length: number;
}

/** Every non-overlapping match, in order, at most `limit` of them; `total` counts all of them (so a cap can be said out loud). */
export function findMatches(text: string, matcher: RegExp, limit: number): { matches: RawMatch[]; total: number } {
  const matches: RawMatch[] = [];
  let total = 0;
  matcher.lastIndex = 0;
  for (let found = matcher.exec(text); found; found = matcher.exec(text)) {
    if (found[0].length === 0) {
      matcher.lastIndex++;
      continue;
    }
    total++;
    if (matches.length < limit) matches.push({ index: found.index, length: found[0].length });
  }
  return { matches, total };
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
  /** The snippet starts / ends part-way through the text (an ellipsis belongs there). */
  cutBefore: boolean;
  cutAfter: boolean;
}

const SNIPPET_RADIUS = 36;

/** A short piece of the text around a match, cut at word boundaries. Plain strings: whatever is in the book is shown as text. */
export function makeSnippet(text: string, index: number, length: number, radius = SNIPPET_RADIUS): Snippet {
  let from = Math.max(0, index - radius);
  let to = Math.min(text.length, index + length + radius);
  // Do not start or end in the middle of a word: move to the next space (if there is one close by).
  if (from > 0) {
    const space = text.indexOf(' ', from);
    if (space !== -1 && space < index) from = space + 1;
  }
  if (to < text.length) {
    const space = text.lastIndexOf(' ', to);
    if (space > index + length) to = space;
  }
  return {
    before: text.slice(from, index),
    match: text.slice(index, index + length),
    after: text.slice(index + length, to),
    cutBefore: from > 0,
    cutAfter: to < text.length,
  };
}
