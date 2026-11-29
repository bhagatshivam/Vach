import { describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';

if (typeof (Promise as unknown as { try?: unknown }).try !== 'function') {
  (Promise as unknown as { try: (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => Promise<unknown> }).try = (fn, ...args) => new Promise((resolve) => resolve(fn(...args)));
}
vi.mock('../lib/pdfWorkerEntry.ts?worker&url', () => ({ default: pathToFileURL(`${process.cwd()}/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs`).href }));

import { archiveFromJSZip, openEpub, sanitizeChapterHtml } from '../lib/epub';
import { openEpubFile } from '../lib/epubFile';
import { ImageStore, ImageTooLargeError } from '../lib/imageProcessor';
import { exceedsNesting, flattenToText } from '../lib/markupGuard';
import { decodeMarkup, detectEncoding } from '../lib/textDecode';
import { describeOpenError } from '../lib/openError';
import { openPdf } from '../lib/pdf';
import { epubZip, opfFor } from './hostile';

const noImages = async () => null;
const noInline = () => ({ url: 'blob:http://localhost/x' });
const chapter = (body: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`;

describe('H-01 markup nested far deeper than any book', () => {
  it('is recognised without building a tree, and ordinary sloppy HTML is not mistaken for it', () => {
    expect(exceedsNesting('<span>'.repeat(100_000) + 'x')).toBe(true);
    expect(exceedsNesting('<div>'.repeat(5000) + 'x' + '</div>'.repeat(5000))).toBe(true);
    expect(exceedsNesting('<b>'.repeat(200_000))).toBe(true);
    // end tags HTML lets an author leave out do not nest
    expect(exceedsNesting('<p>one<p>two'.repeat(5000))).toBe(false);
    expect(exceedsNesting('<ul>' + '<li>item'.repeat(5000) + '</ul>')).toBe(false);
    expect(exceedsNesting('<table>' + '<tr><td>a<td>b'.repeat(5000) + '</table>')).toBe(false);
    expect(exceedsNesting('<div>'.repeat(60) + 'x' + '</div>'.repeat(60))).toBe(false);
    expect(exceedsNesting('<br/>'.repeat(50_000) + '<img src="x">'.repeat(50_000))).toBe(false);
  });

  it('flattens to paragraphs of plain text: every tag gone, entities kept', () => {
    const html = flattenToText('<style>p{}</style><script>alert(1)</script><span>Tom &amp; <b>Jerry</b></span><!-- note -->' + ' word'.repeat(3000));
    expect(html.replace(/<\/?(p|body)>/g, '')).not.toMatch(/[<>]/);
    expect(html).toContain('Tom &amp; Jerry');
    expect((html.match(/<p>/g) ?? []).length).toBeGreaterThan(2);
  });

  it('the guard itself cannot be made to hang: a 10 MB chapter built to make a regular expression backtrack is scanned in well under a second', () => {
    const started = performance.now();
    const attacks = ['<a' + 'a'.repeat(10_000_000), '<a '.repeat(3_000_000), '<script '.repeat(1_200_000), '<!--'.repeat(2_500_000), '<'.repeat(10_000_000), '</'.repeat(5_000_000)];
    for (const attack of attacks) {
      exceedsNesting(attack);
      flattenToText(attack);
    }
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it('counts self-closing and void tags as nothing, and a closing tag with nothing open as nothing', () => {
    expect(exceedsNesting('<div/>'.repeat(5000) + '<br>'.repeat(5000) + '</div>'.repeat(5000))).toBe(false);
    expect(exceedsNesting('<div>'.repeat(1501))).toBe(true);
    expect(exceedsNesting('<div>'.repeat(1500))).toBe(false);
    expect(exceedsNesting('a < b and c > d, 1 <2 and x<y>z')).toBe(false);
  });

  it('a chapter of 30,000 unclosed spans sanitizes in well under two seconds and keeps its text (it froze the parser for tens of seconds)', async () => {
    const started = performance.now();
    const html = await sanitizeChapterHtml(chapter('<h2>Title</h2>' + '<span>'.repeat(30_000) + 'the deep text'), '', noImages, noInline);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(html).toContain('the deep text');
    expect(html).not.toContain('<span');
  });

  it('a book with a hostile chapter still opens, and its other chapters are untouched', async () => {
    const zip = await epubZip({ chapters: { 'c0.xhtml': '<p>fine one</p>', 'c1.xhtml': '<span>'.repeat(50_000) + 'hostile', 'c2.xhtml': '<p>fine three</p>' } });
    const book = await openEpub(archiveFromJSZip(await JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array' }))), 'x');
    expect(await book.loadChapter(0)).toContain('fine one');
    expect(await book.loadChapter(1)).toContain('hostile');
    expect(await book.loadChapter(2)).toContain('fine three');
  });
});

describe('H-10 a picture that declares an enormous size', () => {
  const header = (w: number, h: number) => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0, 0, 0, 0, 0]);
    const v = new DataView(png.buffer);
    v.setUint32(16, w);
    v.setUint32(20, h);
    return png;
  };
  const deps = { viewport: () => ({ width: 360, height: 800, devicePixelRatio: 2 }), createObjectURL: () => 'blob:x/1', revokeObjectURL: () => {}, resample: async () => new Blob(['x']) };

  it('is refused by the image store, never passed through for the browser to decode in full', () => {
    const store = new ImageStore(deps as never);
    expect(() => store.register('big.png', header(60000, 60000), 'image/png', { read: async () => new Uint8Array() })).toThrow(ImageTooLargeError);
    expect(() => store.register('ok.png', header(4000, 3000), 'image/png', { read: async () => new Uint8Array() })).not.toThrow();
  });

  it('costs the chapter only the picture: its text stays, the <img> loses its src', async () => {
    const store = new ImageStore(deps as never);
    const html = await sanitizeChapterHtml(
      chapter('<p>before</p><p><img src="data:image/png;base64,' + btoa(String.fromCharCode(...header(60000, 60000))) + '"/></p><p>after</p>'),
      '',
      noImages,
      (bytes, type, key) => store.register(key, bytes, type, { read: async () => bytes }),
    );
    expect(html).toContain('before');
    expect(html).toContain('after');
    expect(html).not.toMatch(/src=/);
  });
});

describe('H-09 text encodings', () => {
  const utf16 = (text: string, bom = true, le = true) => {
    const out = new Uint8Array((text.length + (bom ? 1 : 0)) * 2);
    const all = (bom ? '﻿' : '') + text;
    for (let i = 0; i < all.length; i++) {
      out[i * 2 + (le ? 0 : 1)] = all.charCodeAt(i) & 255;
      out[i * 2 + (le ? 1 : 0)] = all.charCodeAt(i) >> 8;
    }
    return out;
  };

  it('reads a byte-order mark, a declared encoding and a meta charset', () => {
    expect(detectEncoding(utf16('<p>x</p>'))).toBe('utf-16le');
    expect(detectEncoding(utf16('<p>x</p>', true, false))).toBe('utf-16be');
    expect(detectEncoding(new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><p/>'))).toBe('iso-8859-1');
    expect(detectEncoding(new TextEncoder().encode('<html><head><meta charset="windows-1252"></head>'))).toBe('windows-1252');
    expect(detectEncoding(new TextEncoder().encode('<p>nothing declared</p>'))).toBe('utf-8');
  });

  it('decodes UTF-16, Latin-1 and plain UTF-8 correctly, and an unknown label as UTF-8 without throwing', () => {
    expect(decodeMarkup(utf16('<p>héllo wörld</p>'))).toContain('héllo wörld');
    expect(decodeMarkup(utf16('<p>héllo</p>', true, false))).toContain('héllo');
    const latin1 = Uint8Array.from([...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><p>caf'), 0xe9, ...new TextEncoder().encode('</p>')]);
    expect(decodeMarkup(latin1)).toContain('café');
    expect(decodeMarkup(new TextEncoder().encode('<?xml version="1.0" encoding="x-no-such"?><p>ça va</p>'))).toContain('ça va');
    expect(decodeMarkup(new TextEncoder().encode('<p>日本語 हिन्दी</p>'))).toContain('日本語 हिन्दी');
  });

  it('a whole book whose chapter is in UTF-16 or Latin-1 reads correctly', async () => {
    const zip = await epubZip({ chapters: { 'c0.xhtml': '<p>x</p>' } });
    zip.file('OEBPS/c0.xhtml', utf16(chapter('<p>héllo</p>')));
    const book = await openEpub(archiveFromJSZip(await JSZip.loadAsync(await zip.generateAsync({ type: 'uint8array' }))), 'x');
    expect(await book.loadChapter(0)).toContain('héllo');
  });
});

describe('H-08 failures are said in words', () => {
  it('maps pdf.js exceptions and keeps the message of everything else, never a class name', () => {
    expect(describeOpenError(Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' }))).toBe('This PDF looks damaged, so it could not be opened.');
    expect(describeOpenError(new RangeError('offset is out of bounds'))).toBe('offset is out of bounds');
    expect(describeOpenError('plain string')).toBe('plain string');
    expect(describeOpenError(undefined)).toBe('This book could not be opened.');
  });

  it('a damaged PDF opens to a sentence, not "InvalidPDFException: Invalid PDF structure."', async () => {
    const bytes = new TextEncoder().encode('this is plain text, not a pdf at all');
    await expect(openPdf({ size: bytes.length, read: async (b, e) => bytes.slice(b, e) }, 'x')).rejects.toThrow('This PDF looks damaged, so it could not be opened.');
  });

  it('a damaged EPUB opens to a sentence, not JSZip\'s own wording', async () => {
    const good = await (await epubZip()).generateAsync({ type: 'uint8array' });
    const cut = good.slice(0, good.length >> 1);
    const transport = {
      getSize: async () => cut.length,
      readChunk: async (_u: string, offset: number, length: number) => {
        const slice = cut.slice(offset, offset + length);
        let bin = '';
        for (const b of slice) bin += String.fromCharCode(b);
        return { base64: btoa(bin), length: slice.length };
      },
    };
    const error = await openEpubFile('content://x', 'x', { transport }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/not a readable EPUB/);
    expect((error as Error).message).not.toMatch(/central directory/i);
  });
});

describe('H-11 the reader\'s own anchor and link keys are not a way to carry a URL', () => {
  it('drops a data-vach-link / data-vach-anchor value that names a script or data scheme, keeps ordinary keys', async () => {
    const html = await sanitizeChapterHtml(chapter('<p data-vach-link="javascript:alert(1)" data-vach-anchor="data:text/html,x">a</p><p data-vach-link="fn3" data-vach-anchor="page_17">b</p>'), '', noImages, noInline);
    expect(html).not.toMatch(/javascript|data:text/i);
    expect(html).toContain('data-vach-link="fn3"');
    expect(html).toContain('data-vach-anchor="page_17"');
    void opfFor;
  });
});
