#!/usr/bin/env node
// Hostile and stressful use of the REAL reader and library in headless Chromium (CPU throttled, fake bridge): hostile markup timed in the real
// HTML parser, a 50,000-file library, a book with a 5,000-level contents tree, open/close storms, A-then-B instantly, rotate/resize storms during a
// load, font/theme/search/Contents actions while a book is loading, and the global error guard (a render error anywhere shows a plain message with a
// way back; an unhandled rejection shows a readable notice). Every phase has its own time cap; the whole run is under 15 minutes.
//
//   node scripts/verify/hardening-chromium.mjs        (ONLY=parse,library,storm,guard to pick; PHASE=before records findings, after asserts fixes)

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const require = createRequire(join(repo, 'package.json'));
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('SKIPPED: Playwright is not installed here.');
  process.exit(0);
}
const only = (process.env.ONLY ?? 'parse,heavy,library,storm,guard').split(',');
const CPU = Number(process.env.CPU_SLOWDOWN ?? 4);
const T0 = Date.now();
const stamp = () => `${Math.round((Date.now() - T0) / 1000)}s`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const outDir = join(repo, 'node_modules/.cache/vach-bench/verify-hardening');
const stub = (pattern, file) => ({ name: `stub-${file}`, enforce: 'pre', resolveId: (source) => (pattern.test(source) ? join(here, file) : null) });
await build({
  root: repo,
  configFile: false,
  logLevel: 'error',
  plugins: [stub(/(^|\/)docxFile(\.ts)?$/, 'docxFileStub.ts'), stub(/(^|\/)libraryFolder(\.ts)?$/, 'libraryFolderHardeningStub.ts'), stub(/(^|\/)fileBridge(\.ts)?$/, 'fileBridgeRangeStub.ts'), react()],
  worker: { format: 'es' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir, emptyOutDir: true, minify: false, cssCodeSplit: false, lib: { entry: join(here, 'hardening-entry.tsx'), name: 'vachHardening', formats: ['iife'], fileName: () => 'hardening-entry.js' } },
});
const script = readFileSync(join(outDir, 'hardening-entry.js'), 'utf8');
const css = readdirSync(outDir).filter((n) => n.endsWith('.css')).map((n) => readFileSync(join(outDir, n), 'utf8')).join('\n');

// ---- books ----------------------------------------------------------------------------------------------------------------------------
const { epub, ordinaryEpub } = await import('./syntheticBooks.mjs');
const JSZip = require('jszip');
const files = new Map();
files.set('a.epub', Buffer.from(await epub(Array.from({ length: 12 }, (_, i) => ({ title: `Alpha ${i + 1}`, paragraphs: 8 })), { title: 'Alpha' }), 'base64'));
files.set('b.epub', Buffer.from(await epub(Array.from({ length: 12 }, (_, i) => ({ title: `Bravo ${i + 1}`, paragraphs: 8 })), { title: 'Bravo' }), 'base64'));
files.set('big.epub', Buffer.from(await ordinaryEpub(120), 'base64'));
{
  // a book whose navigation document nests 5,000 levels deep
  const zip = await JSZip.loadAsync(Buffer.from(await epub([{ title: 'One', paragraphs: 3 }, { title: 'Two', paragraphs: 3 }]), 'base64'));
  const deep = '<ol><li><a href="c0.xhtml">x</a>'.repeat(5000) + '</li></ol>'.repeat(5000);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc">${deep}</nav></body></html>`);
  files.set('deepnav.epub', Buffer.from(await zip.generateAsync({ type: 'uint8array' })));
}
{
  // a chapter nested 100,000 spans deep, and one with a 20,000-row table
  const zip = await JSZip.loadAsync(Buffer.from(await epub([{ title: 'One', paragraphs: 3 }, { title: 'Two', paragraphs: 3 }]), 'base64'));
  zip.file('OEBPS/c1.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Two MARK_1</h2>${'<span>'.repeat(100000)}deep</body></html>`);
  files.set('deepspans.epub', Buffer.from(await zip.generateAsync({ type: 'uint8array' })));
}

{
  // 20,000 tiny chapters (a spine as long as a zip allows is 65,535 entries)
  const zip = await JSZip.loadAsync(Buffer.from(await epub([{ title: 'One', paragraphs: 2 }]), 'base64'));
  const N = 20000;
  const items = Array.from({ length: N }, (_, i) => `<item id="m${i}" href="m${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const refs = Array.from({ length: N }, (_, i) => `<itemref idref="m${i}"/>`).join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">x</dc:identifier><dc:title>Many</dc:title></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items}</manifest><spine>${refs}</spine></package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${Array.from({ length: N }, (_, i) => `<li><a href="m${i}.xhtml">Part ${i + 1}</a></li>`).join('')}</ol></nav></body></html>`);
  for (let i = 0; i < N; i++) zip.file(`OEBPS/m${i}.xhtml`, `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Part ${i + 1} MARK_${i}</h2><p>text ${i}</p></body></html>`);
  files.set('manychapters.epub', Buffer.from(await zip.generateAsync({ type: 'uint8array', compression: 'STORE' })));
  // a chapter with a 20,000-row table
  const z2 = await JSZip.loadAsync(Buffer.from(await epub([{ title: 'One', paragraphs: 2 }, { title: 'Two', paragraphs: 2 }]), 'base64'));
  z2.file('OEBPS/c1.xhtml', `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h2>Two MARK_1</h2><table><thead><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr></thead><tbody>${Array.from({ length: 20000 }, (_, i) => `<tr><td>${i}</td><td>some text in a cell</td><td>another cell with words</td><td>${i * 7}</td></tr>`).join('')}</tbody></table></body></html>`);
  files.set('bigtable.epub', Buffer.from(await z2.generateAsync({ type: 'uint8array' })));
  // a PDF whose page content stream has a million graphics-state saves, and one whose first page is fine but second is hostile
  const { PDFDocument, PDFName, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([400, 600]).drawText('The first page is perfectly fine and has some words on it.', { x: 20, y: 500, size: 12, font });
  const hostile = doc.addPage([400, 600]);
  hostile.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('q\n'.repeat(1_000_000), {})));
  doc.addPage([400, 600]).drawText('The third page is fine as well and should still load.', { x: 20, y: 500, size: 12, font });
  files.set('hostile.pdf', Buffer.from(await doc.save({ useObjectStreams: false })));
}

async function serve(page) {
  await page.route('http://vach.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/files/')) {
      const bytes = files.get(decodeURIComponent(url.pathname.slice('/files/'.length)));
      if (!bytes) return route.fulfill({ status: 404, body: '' });
      const range = /bytes=(\d+)-(\d+)?/.exec(route.request().headers().range ?? '');
      if (route.request().method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-length': String(bytes.length), 'accept-ranges': 'bytes' }, body: '' });
      if (!range) return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: bytes });
      const begin = Number(range[1]);
      const end = Math.min(bytes.length - 1, range[2] ? Number(range[2]) : bytes.length - 1);
      return route.fulfill({ status: 206, headers: { 'content-range': `bytes ${begin}-${end}/${bytes.length}`, 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream' }, body: bytes.subarray(begin, end + 1) });
    }
    if (url.pathname.startsWith('/assets/')) {
      const file = join(outDir, url.pathname);
      return existsSync(file) ? route.fulfill({ status: 200, contentType: 'text/javascript', body: readFileSync(file) }) : route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div></body></html>' });
  });
}

const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};

async function openPage(viewport = { width: 360, height: 800 }, { cpu = CPU, install = true } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true });
  const cdp = await page.context().newCDPSession(page);
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error' && !/\[ReaderScreen\]|\[epub\]|\[images\]|\[pdf\]|Failed to load resource|\[docx\]/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  await serve(page);
  await page.goto('http://vach.test/');
  await page.addStyleTag({ content: css });
  await page.evaluate(() => {
    Object.assign(window, { __sampleEpub: '', __sampleDocx: '' });
    const live = new Set();
    const make = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (b) => { const u = make(b); live.add(u); return u; };
    URL.revokeObjectURL = (u) => { live.delete(u); revoke(u); };
    window.__blobLive = () => live.size;
  });
  if (install) await page.addScriptTag({ content: script });
  return { page, cdp, errors };
}
const SEPIA = { theme: 'sepia' };
const reader = (page, file, settings = SEPIA) => page.evaluate(([f, s]) => window.frame.show('reader', s, null, undefined, f), [file, settings]);
const waitContent = async (page, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await page.evaluate(() => Boolean(document.querySelector('.reader-content:not(.pre-reveal) .chapter')))) return true; await sleep(100); } return false; };
const marks = (page) => page.evaluate(() => Array.from(document.querySelectorAll('.reader-content .chapter')).map((c) => /(Alpha|Bravo|MARK_)\s*\d*/.exec(c.textContent ?? '')?.[0] ?? '?').slice(0, 3));

// ==== 1. hostile markup in the real HTML parser ================================================================================================
if (only.includes('parse')) {
  console.log(`--- hostile markup in the real parser (${stamp()})`);
  const { page, errors } = await openPage({ width: 360, height: 800 }, { cpu: 1 });
  const cases = [
    ['100,000 nested spans', '<span>'.repeat(100000) + 'deep'],
    ['10,000 nested divs', '<div>'.repeat(10000) + 'deep' + '</div>'.repeat(10000)],
    ['20,000-row table', `<table>${'<tr><td>1</td><td>cell</td><td>cell</td></tr>'.repeat(20000)}</table>`],
    ['5 MB paragraph', `<p>${'word '.repeat(1_000_000)}</p>`],
    ['200,000 unclosed b tags', '<b>'.repeat(200000) + 'x'],
    ['1 MB of attributes', `<p ${'a="b" '.repeat(100000)}>x</p>`],
  ];
  for (const [name, html] of cases) {
    const r = await Promise.race([page.evaluate((h) => window.h.sanitize(h), html), sleep(60000).then(() => null)]);
    record(`parse: ${name} is sanitized in under 10 s`, Boolean(r) && r.ms < 10000, r ? `${r.ms} ms, ${r.length} chars out` : 'did not finish in 60 s');
    if (!r) break;
  }
  record('parse: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
  // a book whose navigation nests 5,000 levels: it opens and the Contents drawer opens
  for (const [file, what, limit] of [['deepnav.epub', 'a 5,000-level Contents tree', 20000], ['deepspans.epub', 'a chapter nested 100,000 levels deep', 30000]]) {
    const { page: p, errors: e } = await openPage();
    const t = Date.now();
    await Promise.race([reader(p, file), sleep(90000)]);
    const ok = await waitContent(p, 60000);
    const ms = Date.now() - t;
    record(`open: ${what} - the book opens in under ${limit / 1000} s`, ok && ms < limit, `${ms} ms`);
    if (file === 'deepnav.epub') {
      const t2 = Date.now();
      const opened = await Promise.race([p.evaluate(() => window.frame.openToc()), sleep(60000).then(() => 'timeout')]);
      record('open: ...and its Contents drawer opens in under 20 s', opened === true && Date.now() - t2 < 20000, `${Date.now() - t2} ms`);
    }
    record(`open: ${what} - no page errors`, e.length === 0, e.slice(0, 2).join(' | '));
    await p.close();
  }
}

// ==== 1b. long and heavy books ===================================================================================================================
if (only.includes('heavy')) {
  console.log(`--- long and heavy books (${stamp()})`);
  for (const [file, what, limit] of [['manychapters.epub', '20,000 chapters', 30000], ['bigtable.epub', 'a 20,000-row table', 40000]]) {
    const { page, errors } = await openPage();
    const t = Date.now();
    await Promise.race([reader(page, file), sleep(120000)]);
    const ok = await waitContent(page, 90000);
    record(`heavy: ${what} - opens in under ${limit / 1000} s`, ok && Date.now() - t < limit, `${Date.now() - t} ms`);
    if (file === 'manychapters.epub') {
      const t2 = Date.now();
      const opened = await Promise.race([page.evaluate(() => window.frame.openToc()), sleep(60000).then(() => 'timeout')]);
      record('heavy: ...and its 20,000-entry Contents drawer opens in under 15 s', opened === true && Date.now() - t2 < 15000, `${Date.now() - t2} ms`);
    } else {
      await sleep(1500);
      const scrolled = await Promise.race([page.evaluate(async () => { const t0 = performance.now(); for (let i = 0; i < 20; i++) { window.scrollBy(0, 2000); await new Promise((r) => requestAnimationFrame(r)); } return Math.round(performance.now() - t0); }), sleep(60000).then(() => -1)]);
      // Known and not fixed (H-18): a 20,000-row table is slow to scroll. Measured and printed, not asserted; it must only stay answerable.
      console.log(`INFO  heavy: scrolling through a 20,000-row table: 20 jumps of 2,000 px took ${scrolled} ms (H-18, known)`);
      record('heavy: ...and it stays answerable while scrolling (20 jumps of 2,000 px finish within a minute)', scrolled >= 0 && scrolled < 60000, `${scrolled} ms`);
    }
    record(`heavy: ${what} - no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
    await page.close();
  }
  {
    // a PDF with one hostile page between two fine ones: the reader says so on that page and the others load
    const { page } = await openPage();
    await Promise.race([reader(page, 'hostile.pdf'), sleep(120000)]);
    const ok = await waitContent(page, 60000);
    record('heavy: a PDF whose second page hangs the extractor - the first page shows', ok);
    // the hostile page is said to be unreadable, in words, rather than the book waiting for it for ever
    const t = Date.now();
    let said = false;
    for (let i = 0; i < 300 && Date.now() - t < 90000 && !said; i++) { await page.evaluate(() => window.scrollBy(0, 300)); await sleep(300); said = await page.evaluate(() => /could not be loaded/.test(document.body.innerText)); }
    record('heavy: ...and the hostile page says it could not be loaded, within 90 s', said, `${Math.round((Date.now() - t) / 1000)} s`);
    // (the pdf.js worker cannot be preempted, so the pages behind a page that is truly stuck wait for it: measured, not asserted)
    let third = false;
    for (let i = 0; i < 40 && !third; i++) { await page.evaluate(() => window.scrollBy(0, 400)); await sleep(300); third = await page.evaluate(() => /third page/.test(document.body.innerText)); }
    console.log(`INFO  heavy: the page after the hostile one ${third ? 'loaded' : 'was still waiting for the busy pdf.js worker'} (known, H-03)`);
    await page.close();
  }
}

// ==== 2. a 50,000-file library ===================================================================================================================
if (only.includes('library')) {
  console.log(`--- library of 50,000 files (${stamp()})`);
  const { page, errors } = await openPage();
  await page.evaluate(() => {
    const odd = ['\u{1F4DA} emoji.epub', 'مرحبا.pdf', 'ब्रह्माण्ड.docx', 'a‮b.epub', `${'long'.repeat(125)}.epub`, '<b>html</b>.pdf', 'quote".epub', 'x\\y.docx'];
    window.__libraryFiles = Array.from({ length: 50000 }, (_, i) => { const name = i < odd.length ? odd[i] : `Book number ${i} of many.${['epub', 'pdf', 'docx'][i % 3]}`; return { name, uri: `content://x/${i}`, path: name, size: 1000 + i }; });
  });
  const t = Date.now();
  const shown = await page.evaluate(async () => { await window.frame.show('library-books', { theme: 'sepia' }, null); return document.querySelectorAll('.book-row').length; });
  const ms = Date.now() - t;
  record('library: 50,000 files render in under 15 s', ms < 15000 && shown > 0, `${ms} ms, ${shown} rows in the DOM`);
  const typed = await Promise.race([page.evaluate(async () => { const input = document.querySelector('input[type="search"], .library-search input, input'); if (!input) return 'no input'; const t0 = performance.now(); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'number 4999'); input.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 1200)); return `${Math.round(performance.now() - t0 - 1200)}|${document.querySelectorAll('.book-row').length}`; }), sleep(60000).then(() => 'timeout')]);
  record('library: searching 50,000 books answers in under 5 s', typeof typed === 'string' && /^\d+\|/.test(typed) && Number(typed.split('|')[0]) < 5000, String(typed));
  record('library: odd file names (emoji, RTL override, HTML, quotes, 500 characters) show as text and break nothing', (await page.evaluate(() => document.querySelectorAll('.book-row b, .book-row img, .book-row script').length)) === 0 && errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

// ==== 3. storms ==============================================================================================================================
if (only.includes('storm')) {
  console.log(`--- open/close, resize, settings and search storms (${stamp()})`);
  {
    // open A then B instantly: only B is shown, nothing from A
    const { page, errors } = await openPage();
    await page.evaluate(() => { window.frame.show('reader', { theme: 'sepia' }, null, undefined, 'a.epub'); window.frame.show('reader', { theme: 'sepia' }, null, undefined, 'b.epub'); });
    const ok = await waitContent(page, 60000);
    await sleep(2500);
    const m = await marks(page);
    record('storm: A opened and B opened at once - B is on screen, no chapter of A', ok && m.every((x) => /Bravo|MARK/.test(x)) && !m.some((x) => /Alpha/.test(x)), JSON.stringify(m));
    record('storm: ...and no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
    await page.close();
  }
  {
    // open/close storm: 40 rapid open/close cycles, then a normal open still works; no blob URL is left over
    const { page, errors } = await openPage();
    for (let i = 0; i < 40; i++) {
      await page.evaluate(([i]) => { window.frame.show('reader', { theme: 'sepia' }, null, undefined, i % 2 ? 'a.epub' : 'b.epub'); }, [i]);
      await sleep(10 + (i * 7) % 60);
      await page.evaluate(() => window.frame.show('library-books', { theme: 'sepia' }, null));
    }
    await reader(page, 'a.epub');
    const ok = await waitContent(page, 60000);
    await sleep(1500);
    record('storm: 40 open/close cycles, then a normal open works', ok && (await marks(page)).some((x) => /Alpha/.test(x)));
    await page.evaluate(() => window.frame.show('library-books', { theme: 'sepia' }, null));
    await sleep(2500);
    const live = await page.evaluate(() => window.__blobLive());
    record('storm: ...and no blob: URL is left behind when the book is closed', live <= 1, `${live} live`);
    record('storm: ...and no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
    await page.close();
  }
  {
    // rotate/resize storm while a big book loads, font/theme/search/Contents actions at the same time
    const { page, errors } = await openPage();
    const load = reader(page, 'big.epub');
    for (let i = 0; i < 60; i++) {
      await page.setViewportSize(i % 2 ? { width: 360, height: 800 } : { width: 800, height: 360 });
      if (i % 7 === 3) await page.evaluate(() => { const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent === 'Aa'); b?.click(); });
      if (i % 7 === 4) await page.evaluate(() => { const bs = Array.from(document.querySelectorAll('.reader-settings button')); bs[Math.floor(Math.random() * bs.length)]?.click(); });
      if (i % 11 === 5) await page.evaluate(() => document.querySelector('button[aria-label="Contents"]')?.click());
      if (i % 13 === 6) await page.evaluate(() => document.querySelector('button[aria-label="Search in this book"]')?.click());
      await sleep(30);
    }
    await Promise.race([load, sleep(60000)]);
    const ok = await waitContent(page, 90000);
    record('storm: 60 rotations and settings/Contents/search taps while a big book loads - it still opens', ok);
    // type in the search box, if it is open, while the index is still filling; then close everything and read on
    await page.evaluate(() => { const i = document.querySelector('.search-input'); if (i) { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(i, 'caravan'); i.dispatchEvent(new Event('input', { bubbles: true })); } });
    await sleep(1500);
    await page.setViewportSize({ width: 360, height: 800 });
    await sleep(1500);
    const screen = await page.evaluate(() => window.frame.screen());
    record('storm: ...and afterwards the reader shows text (not blank), page errors none', screen.coveredShare > 0.5 && errors.length === 0, `covered ${screen.coveredShare}; ${errors.slice(0, 2).join(' | ')}`);
    await page.close();
  }
}

// ==== 4. the global guard ==========================================================================================================================
if (only.includes('guard')) {
  console.log(`--- global error guard (${stamp()})`);
  {
    // a library whose scan throws: the screen says so in words and is usable
    const { page } = await openPage();
    await page.evaluate(() => { window.__scanFails = true; window.__libraryFiles = []; });
    await page.evaluate(() => window.frame.show('library-books', { theme: 'sepia' }, null)).catch(() => {});
    await sleep(1500);
    const text = await page.evaluate(() => document.body.innerText.slice(0, 300));
    record('guard: a library that cannot be read says so in words (not blank)', text.trim().length > 20, JSON.stringify(text.slice(0, 120)));
    await page.close();
  }
  {
    // an unhandled promise rejection and an uncaught error: a readable notice, the app still works
    const { page } = await openPage();
    await page.evaluate(() => window.frame.show('library-books', { theme: 'sepia' }, null));
    await page.evaluate(() => { Promise.reject(new Error('boom from a stray promise')); });
    await sleep(800);
    const notice = await page.evaluate(() => document.querySelector('[data-vach-error-notice]')?.textContent ?? null);
    record('guard: an unhandled promise rejection shows a readable notice', Boolean(notice) && /went wrong|error/i.test(notice), notice ?? 'no notice');
    await page.close();
  }
  {
    // a render error anywhere (not only in the reader): a plain message and a way back, not a white screen
    const { page } = await openPage();
    await page.evaluate(() => window.h.mountBomb());
    await sleep(300);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vach-test-crash')));
    await sleep(500);
    const screenText = await page.evaluate(() => document.body.innerText.slice(0, 300));
    record('guard: a render error shows a plain message with a way back (not a white screen)', /something went wrong/i.test(screenText) && Boolean(await page.$('button')), JSON.stringify(screenText.slice(0, 100)));
    await page.click('button');
    await sleep(500);
    record('guard: ...and the button starts the screen again', (await page.evaluate(() => document.body.innerText)).includes('the library is showing'));
    await page.close();
  }
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed in ${stamp()}`);
if (failed.length) {
  console.log('FAILED:');
  for (const f of failed) console.log(`  ${f.name}  ${f.detail}`);
  process.exit(1);
}
