import { describe, expect, it } from 'vitest';
import { MIN_QUERY_LENGTH, buildMatcher, buildText, findMatches, foldLatinLetter, htmlToSearchText, makeSnippet, normalizeQuery } from './search';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html').body;
const search = (text: string, query: string) => {
  const matcher = buildMatcher(query);
  return matcher ? findMatches(text, matcher, 100).matches.map((m) => text.slice(m.index, m.index + m.length)) : null;
};

describe('the text of a chapter', () => {
  it('is the text of its nodes, with block boundaries as single spaces', () => {
    expect(buildText(parse('<p>Hello</p><p>world</p>')).text).toBe('Hello world');
    expect(buildText(parse('<h2>Title</h2><p>One <em>two</em> three</p><ul><li>a</li><li>b</li></ul>')).text).toBe('Title One two three a b');
  });

  it('keeps words together across inline markup, and does not run blocks together', () => {
    expect(buildText(parse('<p>un<b>believ</b>able</p>')).text).toBe('unbelievable');
    expect(buildText(parse('<p>end</p><p>start</p>')).text).toBe('end start');
    expect(buildText(parse('<table><tr><td>a</td><td>b</td></tr></table>')).text).toBe('a b');
    expect(buildText(parse('<p>line<br>break</p>')).text).toBe('line break');
  });

  it('collapses any run of whitespace - spaces, newlines, tabs, no-break spaces - to one space', () => {
    expect(buildText(parse('<p>a \n\t  b  c d</p>')).text).toBe('a b c d');
  });

  it('drops soft hyphens, even in the middle of a word or of a run of whitespace', () => {
    expect(buildText(parse('<p>inter­national</p>')).text).toBe('international');
    expect(buildText(parse('<p>a ­ b</p>')).text).toBe('a b');
  });

  it('leaves out scripts, styles and the reader\'s own chrome', () => {
    expect(buildText(parse('<p>text</p><style>p{}</style><script>var x</script><div data-vach-ui="">Expand Grid</div><p>more</p>')).text).toBe('text more');
  });

  it('is NFC and nothing more: a decomposed accent is composed, Devanagari is untouched', () => {
    expect(buildText(parse('<p>café</p>')).text).toBe('café');
    const devanagari = 'हिन्दी में खोज'; // matras, a virama, a conjunct
    expect(buildText(parse(`<p>${devanagari}</p>`)).text).toBe(devanagari.normalize('NFC'));
    expect(buildText(parse('<p>क़</p>')).text).toBe('क़'.normalize('NFC')); // nukta forms stay as NFC leaves them
  });

  it('builds exactly the same text with and without the map (the index and the page must agree)', () => {
    const html = '<p>Café ­au  lait</p><div>a<b> b</b> <i>c</i></div><table><tr><td>x</td><td> y </td></tr></table><p>café   end</p><p>हिन्दी  भाषा</p>';
    const root = parse(html);
    const plain = buildText(root).text;
    const mapped = buildText(root, { map: true });
    expect(mapped.text).toBe(plain);
    expect(mapped.map!.node.length).toBe(plain.length);
  });

  it('is the same from the index\'s parse of the HTML and from the live, mounted chapter - including after reader chrome was added', () => {
    const html = '<h2>One</h2><p>The <em>quick</em> brown\n fox</p><table><tr><td>cell</td></tr></table><p>tail</p>';
    const indexText = htmlToSearchText(html);
    const live = document.createElement('section');
    live.innerHTML = html;
    // what the table adapter does: add chrome beside the table
    const chrome = document.createElement('div');
    chrome.setAttribute('data-vach-ui', '');
    chrome.textContent = 'Expand Grid';
    live.querySelector('table')!.before(chrome);
    expect(buildText(live).text).toBe(indexText);
  });

  it('maps characters back to the nodes they came from', () => {
    const root = parse('<p>ab<b>cd</b> ef</p>');
    const { text, map } = buildText(root, { map: true });
    expect(text).toBe('abcd ef');
    const at = (i: number) => [map!.nodes[map!.node[i]].data, map!.start[i], map!.end[i]];
    expect(at(0)).toEqual(['ab', 0, 1]);
    expect(at(2)).toEqual(['cd', 0, 1]);
    expect(at(4)).toEqual([' ef', 0, 1]); // the space is the first character of " ef"
    expect(at(6)).toEqual([' ef', 2, 3]);
  });
});

describe('the query', () => {
  it(`needs at least ${MIN_QUERY_LENGTH} characters`, () => {
    expect(normalizeQuery('a')).toBeNull();
    expect(normalizeQuery('  a ')).toBeNull();
    expect(normalizeQuery('')).toBeNull();
    expect(normalizeQuery('ab')).toBe('ab');
    expect(buildMatcher('x')).toBeNull();
    expect(normalizeQuery('क')).toBeNull(); // one character
    expect(normalizeQuery('कि')).toBe('कि');
  });

  it('is case-insensitive', () => {
    expect(search('The Quick QUICK quick', 'quick')).toEqual(['Quick', 'QUICK', 'quick']);
    expect(search('Élan ÉLAN élan', 'ÉLAN')).toEqual(['Élan', 'ÉLAN', 'élan']);
  });

  it('folds Latin accents both ways', () => {
    expect(search('café Café CAFÉ cafe', 'cafe')).toEqual(['café', 'Café', 'CAFÉ', 'cafe']);
    expect(search('café Café cafe', 'café')).toEqual(['café', 'Café', 'cafe']);
    expect(search('Zoë Zoe', 'zoe')).toEqual(['Zoë', 'Zoe']);
    expect(search('naïve résumé', 'resume')).toEqual(['résumé']);
    expect(search('Łódź Lodz', 'lodz')).toEqual(['Łódź', 'Lodz']);
    expect(search('Søren Soren', 'soren')).toEqual(['Søren', 'Soren']);
    expect(search('Ångström', 'angstrom')).toEqual(['Ångström']);
  });

  it('does not fold anything that is not a Latin accent', () => {
    expect(search('привет прИвет', 'привет')).toEqual(['привет', 'прИвет']); // case yes
    expect(search('йод иод', 'иод')).toEqual(['иод']); // Cyrillic breve is not folded
    expect(search('άλφα αλφα', 'αλφα')).toEqual(['αλφα']); // Greek tonos is not folded
  });

  it('does not strip combining marks or matras in Devanagari', () => {
    const text = 'हिन्दी हिंदी हिन्दु किताब किताबें';
    expect(search(text, 'हिन्दी')).toEqual(['हिन्दी']);
    expect(search(text, 'हिंदी')).toEqual(['हिंदी']);
    expect(search(text, 'हिन्दु')).toEqual(['हिन्दु']); // a different vowel sign: a different word
    expect(search(text, 'किताब')).toEqual(['किताब', 'किताब']); // also the start of किताबें
    expect(search(text, 'किताबें')).toEqual(['किताबें']);
    // a base consonant alone does not match the same consonant with a matra
    expect(search('कि का कु', 'का')).toEqual(['का']);
  });

  it('matches Devanagari typed decomposed or composed alike (NFC)', () => {
    const composed = 'क़िताब'; // with U+0958 style nukta where NFC leaves it decomposed
    const text = composed.normalize('NFC') + ' text';
    expect(search(text, composed.normalize('NFD'))).toEqual([composed.normalize('NFC')]);
  });

  it('matches whitespace in the query against any whitespace in the text, and the query\'s own odd spacing', () => {
    const text = buildText(parse('<p>the long road\n   home</p><p>road­home</p>')).text;
    expect(search(text, 'long road')).toEqual(['long road']);
    expect(search(text, 'long   road')).toEqual(['long road']);
    expect(search(text, 'long road')).toEqual(['long road']);
    expect(search(text, 'road home')).toEqual(['road home']); // not the second paragraph: its soft hyphen is no space ...
    expect(search(text, 'roadhome')).toEqual(['roadhome']); // ... it is nothing at all: the word is whole
    expect(search(text, 'home road')).toEqual(['home road']); // and a phrase may run across the end of a paragraph
  });

  it('treats regular-expression characters in the query as plain text', () => {
    expect(search('what? (yes) a.b a*b [x] \\ end', 'what?')).toEqual(['what?']);
    expect(search('what? (yes) a.b a*b [x]', '(yes)')).toEqual(['(yes)']);
    expect(search('a.b axb', 'a.b')).toEqual(['a.b']);
    expect(search('a*b aab', 'a*b')).toEqual(['a*b']);
    expect(search('[x] x', '[x]')).toEqual(['[x]']);
    expect(search('a/b a-b', 'a-b')).toEqual(['a-b']);
  });

  it('finds non-overlapping matches in order, and counts past the cap', () => {
    const matcher = buildMatcher('aa')!;
    expect(findMatches('aaaaa', matcher, 10).matches).toEqual([{ index: 0, length: 2 }, { index: 2, length: 2 }]);
    const many = findMatches('ab '.repeat(50), buildMatcher('ab')!, 10);
    expect(many.matches).toHaveLength(10);
    expect(many.total).toBe(50);
  });

  it('knows which letters fold', () => {
    expect(foldLatinLetter('é')).toBe('e');
    expect(foldLatinLetter('Ñ')).toBe('n');
    expect(foldLatinLetter('ø')).toBe('o');
    expect(foldLatinLetter('e')).toBeNull();
    expect(foldLatinLetter('ा')).toBeNull();
    expect(foldLatinLetter('й')).toBeNull();
    expect(foldLatinLetter('æ')).toBeNull(); // a ligature is left alone
  });
});

describe('snippets', () => {
  const text = 'It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness';

  it('cuts a short piece around the match at word boundaries', () => {
    const index = text.indexOf('worst');
    const snippet = makeSnippet(text, index, 5);
    expect(snippet.match).toBe('worst');
    expect(snippet.before.length).toBeLessThanOrEqual(40);
    expect(snippet.after.length).toBeLessThanOrEqual(40);
    expect(snippet.cutBefore).toBe(true);
    expect(snippet.cutAfter).toBe(true);
    expect(snippet.before.startsWith(' ')).toBe(false);
    expect(`${snippet.before}${snippet.match}${snippet.after}`).toBe(text.slice(text.indexOf(snippet.before + snippet.match), text.indexOf(snippet.before + snippet.match) + (snippet.before + snippet.match + snippet.after).length));
  });

  it('is the whole text, uncut, when the text is short', () => {
    expect(makeSnippet('a short line', 2, 5)).toEqual({ before: 'a ', match: 'short', after: ' line', cutBefore: false, cutAfter: false });
  });

  it('is plain strings - markup in the book stays markup-looking text', () => {
    const evil = 'before <img src=x onerror=alert(1)> and <script>alert(2)</script> after';
    const snippet = makeSnippet(evil, evil.indexOf('<script>'), 8);
    expect(typeof snippet.before).toBe('string');
    expect(snippet.match).toBe('<script>');
    expect(snippet.before).toContain('<img');
  });
});
