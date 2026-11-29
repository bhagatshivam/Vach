import { describe, it } from 'vitest';
import { appendFileSync } from 'node:fs';
const out = (line: string) => appendFileSync(process.env.PROBE_OUT ?? '/tmp/probe.out', line + '\n');
import JSZip from 'jszip';
import { archiveFromJSZip, openEpub } from '../lib/epub';
import { openZip } from '../lib/zipReader';
import { attempt, epubBytes, epubZip, navFor, opfFor, rawZip, shell } from './hostile';

// ATTACK PROBES (exploratory): every attack runs, its outcome is printed as PROBE lines. Nothing here asserts; findings are
// read from the output.
const log = (r: { name: string; outcome: string; ms: number; message?: string }, extra = '') => out(`PROBE epub | ${r.name} | ${r.outcome} ${r.ms}ms ${r.message ?? ''} ${extra}`);

async function open(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const book = await openEpub(archiveFromJSZip(zip), 'Fallback');
  const html: string[] = [];
  for (let i = 0; i < Math.min(book.chapterCount, 3); i++) html.push(await book.loadChapter(i));
  const toc = await book.toc();
  return { book, html, toc };
}
async function openRanged(bytes: Uint8Array) {
  const archive = await openZip({ size: bytes.length, read: async (b, e) => bytes.slice(b, e) });
  return archive;
}

describe('probe: EPUB containers', () => {
  it('runs', async () => {
    const good = await epubBytes({ chapters: { 'c0.xhtml': '<p>one</p>', 'c1.xhtml': '<p>two</p>' } });
    const cases: Array<[string, () => Promise<unknown>]> = [
      ['truncated zip (half)', () => open(good.slice(0, good.length >> 1))],
      ['truncated zip (no EOCD)', () => open(good.slice(0, good.length - 30))],
      ['empty bytes', () => open(new Uint8Array(0))],
      ['random bytes', () => open(Uint8Array.from({ length: 4096 }, (_, i) => (i * 37) & 255))],
      ['bad central directory signature (jszip)', () => open(rawZip([{ name: 'a', data: new Uint8Array(4) }], { corruptCentralSignature: true }))],
      ['bad central directory signature (ranged reader)', () => openRanged(rawZip([{ name: 'a', data: new Uint8Array(4) }], { corruptCentralSignature: true }))],
      ['unknown compression method 99 (jszip)', async () => (await open(rawZip([{ name: 'META-INF/container.xml', data: new Uint8Array(10), method: 99 }])))],
      ['unknown compression method 99 (ranged)', async () => { const a = await openRanged(rawZip([{ name: 'x', data: new Uint8Array(10), method: 99 }])); return a.read('x', 1000); }],
      ['encrypted entry (ranged)', async () => { const a = await openRanged(rawZip([{ name: 'x', data: new Uint8Array(10), flags: 0x0801 }])); return a.read('x', 1000); }],
      ['declared size 4 GB, real 10 bytes (ranged)', async () => { const a = await openRanged(rawZip([{ name: 'x', data: new Uint8Array(10), declaredUncompressed: 0xfffffff0 }])); return a.read('x', 1000); }],
      ['entry count says 65535, directory has 1', () => openRanged((() => { const z = rawZip([{ name: 'a', data: new Uint8Array(1) }]); const v = new DataView(z.buffer); v.setUint16(z.length - 14, 65535, true); v.setUint16(z.length - 12, 65535, true); return z; })())],
      ['central directory size 4 GB (ranged)', () => openRanged((() => { const z = rawZip([{ name: 'a', data: new Uint8Array(1) }]); const v = new DataView(z.buffer); v.setUint32(z.length - 10, 0xfffffff0, true); return z; })())],
      ['central directory offset past end (ranged)', () => openRanged((() => { const z = rawZip([{ name: 'a', data: new Uint8Array(1) }]); const v = new DataView(z.buffer); v.setUint32(z.length - 6, 0x7fffffff, true); return z; })())],
      ['zip bomb: 60 MB of zeros in one chapter (jszip)', async () => { const zip = await epubZip(); zip.file('OEBPS/c0.xhtml', new Uint8Array(60 * 1024 * 1024), { compression: 'DEFLATE' }); const b = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }); const r = await open(b); return `${b.length} bytes -> ${r.html[0].slice(0, 60)}`; }],
      ['65,535 tiny entries (jszip)', async () => { const zip = await epubZip(); for (let i = 0; i < 65000; i++) zip.file(`junk/${i}.txt`, 'x'); const b = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }); const r = await open(b); return `${b.length} bytes, ${r.book.chapterCount} chapters`; }],
      ['65,535 tiny entries (ranged)', async () => { const zip = await epubZip(); for (let i = 0; i < 65000; i++) zip.file(`junk/${i}.txt`, 'x'); const b = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' }); const a = await openRanged(b); return a.entries.size; }],
      ['path traversal / odd names', async () => { const b = await epubBytes({ chapters: { 'c0.xhtml': '<p>x<img src="../../../etc/passwd"><img src="/abs/x.png"><img src="..\\\\..\\\\x.png"></p>' }, extra: { '../../evil.txt': 'x', '/abs.txt': 'x', 'a\u0000b.txt': 'x', 'ﷲ‮exe.txt': 'x', ['n'.repeat(60000)]: 'x' } }); return (await open(b)).html[0]; }],
      ['missing container.xml', async () => open(await epubBytes({ container: null }))],
      ['container.xml garbage', async () => open(await epubBytes({ container: '<<<not xml' }))],
      ['container.xml points at a missing OPF', async () => open(await epubBytes({ opf: null }))],
      ['OPF garbage', async () => open(await epubBytes({ opf: '\u0000\u0001garbage' }))],
      ['OPF empty spine', async () => open(await epubBytes({ spine: [] }))],
      ['spine names a file that does not exist', async () => { const names = ['c0.xhtml', 'c1.xhtml']; return open(await epubBytes({ chapters: { 'c0.xhtml': '<p>a</p>' }, opf: opfFor(names, names) })); }],
      ['no nav and no ncx', async () => open(await epubBytes({ nav: null }))],
      ['nav is garbage', async () => open(await epubBytes({ nav: '<nav><ol><li><a href="#"' }))],
      ['TOC with duplicate and circular targets', async () => open(await epubBytes({ chapters: { 'c0.xhtml': '<p>a</p>', 'c1.xhtml': '<p>b</p>' }, nav: navFor([['c0.xhtml', 'A'], ['c0.xhtml', 'A again'], ['c1.xhtml#x', 'B'], ['c0.xhtml#', 'loop'], ['nav.xhtml', 'self']]) }))],
      ['TOC 50,000 entries', async () => { const names = ['c0.xhtml']; return open(await epubBytes({ nav: navFor(Array.from({ length: 50000 }, (_, i) => ['c0.xhtml#' + i, 'T' + i] as [string, string])) })); }],
      ['TOC nested 5,000 levels', async () => { const deep = '<ol><li><a href="c0.xhtml">x</a>'.repeat(5000) + '</li></ol>'.repeat(5000); return open(await epubBytes({ nav: `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc">${deep}</nav></body></html>` })); }],
      ['book title 1 MB', async () => open(await epubBytes({ title: 'T'.repeat(1024 * 1024) }))],
      ['empty chapter', async () => open(await epubBytes({ chapters: { 'c0.xhtml': '' } }))],
      ['chapter is not XML', async () => open(await epubBytes({ chapters: { 'c0.xhtml': '<html><body><p>unclosed <b>bold<i>x</body>' } }))],
      ['chapter in UTF-16', async () => { const zip = await epubZip(); const t = '﻿<p>héllo</p>'; const u = new Uint8Array(t.length * 2); for (let i = 0; i < t.length; i++) { u[i * 2] = t.charCodeAt(i) & 255; u[i * 2 + 1] = t.charCodeAt(i) >> 8; } zip.file('OEBPS/c0.xhtml', u); const r = await open(await zip.generateAsync({ type: 'uint8array' })); return r.html[0].slice(0, 80); }],
      ['chapter in Latin-1 declared', async () => { const zip = await epubZip(); zip.file('OEBPS/c0.xhtml', Uint8Array.from([...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><html xmlns="http://www.w3.org/1999/xhtml"><body><p>caf'), 0xe9, ...new TextEncoder().encode('</p></body></html>')])); const r = await open(await zip.generateAsync({ type: 'uint8array' })); return r.html[0].slice(0, 80); }],
      ['RTL + mixed scripts', async () => { const r = await open(await epubBytes({ chapters: { 'c0.xhtml': '<p dir="rtl">مرحبا بالعالم <span lang="en">Hello</span> שלום עולם हिन्दी 日本語 ‮‭⁦</p>' } })); return r.html[0]; }],
      ['one 5 MB paragraph', async () => { const r = await open(await epubBytes({ chapters: { 'c0.xhtml': `<p>${'word '.repeat(1_000_000)}</p>` } })); return r.html[0].length; }],
      ['20,000-row table', async () => { const rows = Array.from({ length: 20000 }, (_, i) => `<tr><td>${i}</td><td>cell</td><td>cell</td></tr>`).join(''); const r = await open(await epubBytes({ chapters: { 'c0.xhtml': `<table>${rows}</table>` } })); return r.html[0].length; }],
      ['nesting 10,000 divs', async () => { const r = await open(await epubBytes({ chapters: { 'c0.xhtml': '<div>'.repeat(10000) + 'deep' + '</div>'.repeat(10000) } })); return r.html[0].length; }],
      ['nesting 100,000 spans', async () => { const r = await open(await epubBytes({ chapters: { 'c0.xhtml': '<span>'.repeat(100000) + 'deep' } })); return r.html[0].length; }],
      ['10 MB chapter of text (cap is 10 MiB)', async () => { const r = await open(await epubBytes({ chapters: { 'c0.xhtml': `<p>${'x'.repeat(10 * 1024 * 1024)}</p>` } })); return r.html[0].slice(0, 80); }],
      ['image: IHDR declares 60000x60000, 100 bytes', async () => { const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0xea, 0x60, 0, 0, 0xea, 0x60, 8, 2, 0, 0, 0, 0, 0, 0, 0]); const zip = await epubZip({ chapters: { 'c0.xhtml': '<p><img src="b.png"/></p>' }, opf: null }); zip.file('OEBPS/content.opf', opfFor(['c0.xhtml'], ['c0.xhtml']).replace('</manifest>', '<item id="im" href="b.png" media-type="image/png"/></manifest>')); zip.file('OEBPS/b.png', png); const r = await open(await zip.generateAsync({ type: 'uint8array' })); return r.html[0]; }],
      ['image: not an image, declared png', async () => { const zip = await epubZip({ chapters: { 'c0.xhtml': '<p><img src="b.png"/></p>' }, opf: null }); zip.file('OEBPS/content.opf', opfFor(['c0.xhtml'], ['c0.xhtml']).replace('</manifest>', '<item id="im" href="b.png" media-type="image/png"/></manifest>')); zip.file('OEBPS/b.png', 'this is not a png at all'); const r = await open(await zip.generateAsync({ type: 'uint8array' })); return r.html[0]; }],
      ['image: SVG with script and external refs as an image', async () => { const zip = await epubZip({ chapters: { 'c0.xhtml': '<p><img src="b.svg"/></p>' }, opf: null }); zip.file('OEBPS/content.opf', opfFor(['c0.xhtml'], ['c0.xhtml']).replace('</manifest>', '<item id="im" href="b.svg" media-type="image/svg+xml"/></manifest>')); zip.file('OEBPS/b.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><image href="http://evil.example/x.png"/><foreignObject><iframe src="javascript:alert(3)"/></foreignObject></svg>'); const r = await open(await zip.generateAsync({ type: 'uint8array' })); return r.html[0]; }],
      ['chapter: inline SVG wrapper image with external href', async () => { const r = await open(await epubBytes({ chapters: { 'c0.xhtml': '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="http://evil.example/x.png" width="10" height="10"/><script>alert(1)</script></svg><p>after</p>' } })); return r.html[0]; }],
    ];
    const only = process.env.PROBE_CASE;
    if (only === undefined) {
      out(`PROBECOUNT ${cases.length}`);
      cases.forEach(([n], i) => out(`PROBENAME ${i} ${n}`));
      return;
    }
    for (const [name, run] of cases.filter((_, i) => String(i) === only)) {
      const r = await attempt(name, run, 60000);
      log(r, r.outcome === 'ok' ? String(JSON.stringify(r.result ?? '')).slice(0, 110).replace(/\n/g, ' ') : '');
    }
    void shell;
  }, 900000);
});
