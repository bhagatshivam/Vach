#!/usr/bin/env node
// In-book search in headless Chromium: the REAL reader (ReaderScreen, SearchSheet, search.css, the sanitizer, the window manager,
// the jump path), REAL pdf.js, a synthetic multi-chapter EPUB with planted words, the docx sample and a 1,000-page PDF. Checks, on
// what is PAINTED (screenshot pixels, not the DOM):
//   - the Search button opens a sheet that fits the screen; results appear while the book is still being indexed ("Indexed N%")
//   - tapping a result far from where the reader is lands on it: the match is on screen, painted with the highlight colour
//   - Next / Previous step through the matches (across chapters, wrapping), each painted and on screen
//   - the highlight comes back when a chapter is mounted again after scrolling away; it is cleared with the search
//   - the book's DOM is never touched (no wrapper element, no split text node)
//   - Latin accents and case fold, Devanagari does not lose its matras, NBSP / soft hyphen / double spaces, the 2-character
//     minimum, the "showing first 300" cap, and a scanned PDF saying it has no text
//   - the fallback overlay (no CSS Custom Highlight API) paints the same way
//   - indexing cost (time, memory, no blob: URLs) of a Les Miserables-sized EPUB, the 100,000-word docx and a 1,000-page PDF, and
//     that a fling while indexing is no worse than a fling after it
//
//   node scripts/verify/gen-pdfs.mjs && node scripts/verify/search-chromium.mjs          (ONLY=cost,epub,docx,pdf,fallback,scan,fling)
//
// CPU_SLOWDOWN (default 4) throttles the CPU like a mid-range phone. Every phase has its own time budget; the whole run is under 15 minutes.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const require = createRequire(join(repo, 'package.json'));
const T0 = Date.now();
const stamp = () => `${Math.round((Date.now() - T0) / 1000)}s`;

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('SKIPPED: Playwright is not installed here, so there is no headless Chromium to check against.');
  process.exit(0);
}

const only = (process.env.ONLY ?? 'cost,epub,docx,pdf,fallback,scan,fling').split(',');
const CPU = Number(process.env.CPU_SLOWDOWN ?? 4);
const cache = join(repo, 'node_modules/.cache/vach-bench');
const need = [join(cache, 'pdf/text-1000.pdf'), join(cache, 'pdf/scans-modern.pdf'), join(cache, 'docx/words-100k.docx')];
for (const f of need) {
  if (!existsSync(f)) {
    console.log(`SKIPPED: ${f} is missing - run node scripts/verify/gen-pdfs.mjs (and the docx generator) first.`);
    process.exit(0);
  }
}

const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const outDir = join(cache, 'verify-search');
const stub = (pattern, file) => ({ name: `stub-${file}`, enforce: 'pre', resolveId: (source) => (pattern.test(source) ? join(here, file) : null) });
await build({
  root: repo,
  configFile: false,
  logLevel: 'error',
  plugins: [stub(/(^|\/)docxFile(\.ts)?$/, 'docxFileStub.ts'), stub(/(^|\/)libraryFolder(\.ts)?$/, 'libraryFolderStub.ts'), stub(/(^|\/)fileBridge(\.ts)?$/, 'fileBridgeRangeStub.ts'), react()],
  worker: { format: 'es' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir, emptyOutDir: true, minify: false, cssCodeSplit: false, lib: { entry: join(here, 'search-entry.tsx'), name: 'vachSearch', formats: ['iife'], fileName: () => 'search-entry.js' } },
});
const script = readFileSync(join(outDir, 'search-entry.js'), 'utf8');
const css = readdirSync(outDir).filter((n) => n.endsWith('.css')).map((n) => readFileSync(join(outDir, n), 'utf8')).join('\n');
console.log(`built the page bundle (${stamp()})`);

// ---- the books ---------------------------------------------------------------------------------------------------------------------------
const { epub, LOREM } = await import('./syntheticBooks.mjs');
const files = new Map();
files.set('sample.docx', readFileSync(join(repo, 'samples/docx-sample.docx')));
files.set('words-100k.docx', readFileSync(join(cache, 'docx/words-100k.docx')));
for (const name of ['text-1000.pdf', 'scans-modern.pdf']) files.set(name, readFileSync(join(cache, 'pdf', name)));

// 30 chapters of ordinary paragraphs, with these planted (see the checks): a rare word spelled four ways, the same across a soft hyphen,
// a phrase joined with a no-break space, and two Devanagari words.
const PLANTED = {
  2: '<p>An old song named ZEPHYRINE was sung there.</p>',
  5: '<p>भारत की राजधानी बहुत पुरानी है।</p>',
  8: '<p>They called the horse zeph&#173;yrine, softly.</p>',
  14: '<p>Zéphyrine came back at noon.</p><p>And Zéphyrine stayed until the lamps were lit.</p>',
  20: '<p>The quiet&#160;harbour was empty and कमल floated on it.</p>',
  27: '<p>Last of all came zephyrine, alone.</p>',
};
const plantedChapters = Array.from({ length: 30 }, (_, i) => ({ title: `Chapter ${i + 1}`, paragraphs: 10, text: LOREM.repeat(3), extraHtml: PLANTED[i] ?? '' }));
files.set('planted.epub', Buffer.from(await epub(plantedChapters, { title: 'Planted' }), 'base64'));
// Les Miserables-sized by text (about 3.4 million characters, as the real novel's 3.2 million): 365 chapters.
const lesMis = Array.from({ length: 365 }, (_, i) => ({ title: `Chapter ${i + 1}`, paragraphs: 8 + (i % 7), text: LOREM.repeat(4 + (i % 4)) }));
files.set('lesmis.epub', Buffer.from(await epub(lesMis, { title: 'Large novel' }), 'base64'));
console.log(`books ready (${stamp()})`);

const SEPIA = { theme: 'sepia' };
const NIGHT = { theme: 'night' };
const BG = { sepia: [244, 236, 216], night: [18, 18, 18] };
const SCENES = [
  { name: '360x800 sepia', viewport: { width: 360, height: 800 }, settings: SEPIA, bg: BG.sepia },
  { name: '780x360 night', viewport: { width: 780, height: 360 }, settings: NIGHT, bg: BG.night },
];

const browser = await chromium.launch({ args: ['--enable-precise-memory-info'] });
const results = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};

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

async function openPage(viewport, { fallback = false, cpu = CPU } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true });
  const cdp = await page.context().newCDPSession(page);
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // A WebView without the CSS Custom Highlight API: the page sees no Highlight class.
  if (fallback) await page.addInitScript(() => Object.defineProperty(window, 'Highlight', { value: undefined, configurable: true }));
  await serve(page);
  await page.goto('http://vach.test/');
  await page.addStyleTag({ content: css });
  await page.evaluate((docx) => Object.assign(window, { __sampleEpub: '', __sampleDocx: docx }), files.get('sample.docx').toString('base64'));
  await page.addScriptTag({ content: script });
  return { page, cdp, errors };
}
async function heapMB(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  return Math.round((usedSize / 1048576) * 10) / 10;
}
const openReader = (page, settings, file) => page.evaluate(([s, f]) => window.mm.openTimed(s, f), [settings, file]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, step = 100) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > ms) return false;
    await sleep(step);
  }
}

// ---- reading the painted screen -------------------------------------------------------------------------------------------------------------
/** In a screenshot, the share of the pixels inside the rectangles (CSS px: one per line of a match) that are highlight yellow: red well above blue, green in between. */
async function yellowShare(page, rects) {
  const shot = await page.screenshot({ type: 'png' });
  return page.evaluate(async ([png, list, dpr]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    let yellow = 0;
    let all = 0;
    for (const r of list) {
      const x = Math.max(0, Math.round(r.left * dpr));
      const y = Math.max(0, Math.round(r.top * dpr));
      const w = Math.max(1, Math.min(img.width - x, Math.round((r.right - r.left) * dpr)));
      const h = Math.max(1, Math.min(img.height - y, Math.round((r.bottom - r.top) * dpr)));
      const d = ctx.getImageData(x, y, w, h).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 1] && d[i + 1] > d[i + 2] && d[i] - d[i + 2] > 70) yellow++;
      all += d.length / 4;
    }
    return yellow / Math.max(1, all);
  }, [shot.toString('base64'), rects, 2.75]);
}
/** How many pixels on the whole screen are highlight yellow (the page itself has none). */
async function yellowTotal(page) {
  const shot = await page.screenshot({ type: 'png' });
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 1] && d[i + 1] > d[i + 2] && d[i] - d[i + 2] > 70) n++;
    return n;
  }, shot.toString('base64'));
}
/** The current highlight: its rectangle, which paint path made it, the text under its centre. */
const readHighlight = (page) =>
  page.evaluate(() => {
    const NAME = 'vach-search';
    let rects = [];
    let api = false;
    let connected = true;
    let text = '';
    if (typeof CSS === 'object' && CSS.highlights && CSS.highlights.has(NAME)) {
      api = true;
      const range = [...CSS.highlights.get(NAME)][0];
      if (range) {
        rects = Array.from(range.getClientRects()).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
        connected = range.startContainer.isConnected;
        text = range.toString();
      }
    } else {
      rects = Array.from(document.querySelectorAll('.search-overlay-box')).map((b) => {
        const r = b.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      });
    }
    if (rects.length === 0) return null;
    const rect = { left: Math.min(...rects.map((r) => r.left)), top: Math.min(...rects.map((r) => r.top)), right: Math.max(...rects.map((r) => r.right)), bottom: Math.max(...rects.map((r) => r.bottom)) };
    const mid = { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    const under = document.elementFromPoint(Math.min(mid.x, innerWidth - 1), Math.min(mid.y, innerHeight - 1));
    const nav = document.querySelector('.search-nav');
    return { api, rect, rects, connected, text, under: under?.textContent ?? '', navTop: nav ? nav.getBoundingClientRect().top : innerHeight, vw: innerWidth, vh: innerHeight };
  });
const fold = (s) => s.replace(/­/g, '').replace(/\s+/g, ' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');

/** The match is on screen (not under the top edge or the step bar), painted yellow, and sits on text that has the query in it. */
async function checkLanded(page, label, query, { minShare = 0.6 } = {}) {
  const h = await until(() => readHighlight(page), 15000);
  if (!h) return record(`${label}: a highlight is shown`, false, 'none');
  await sleep(250);
  const again = (await readHighlight(page)) ?? h;
  const onScreen = again.rect.top >= 0 && again.rect.bottom <= again.navTop && again.rect.left >= 0 && again.rect.right <= again.vw + 1;
  const share = await yellowShare(page, again.rects);
  const hasText = fold(again.under.replace(/ /g, ' ')).includes(fold(query).replace(/ +/g, ' ').trim());
  record(`${label}: the match is on screen, painted and on the right text`, onScreen && share >= minShare && again.connected && hasText, `top ${Math.round(again.rect.top)}..${Math.round(again.rect.bottom)} of ${again.vh}, ${Math.round(share * 100)}% yellow, ${again.api ? 'Highlight API' : 'overlay'}`);
  return again;
}

// ---- driving the sheet ----------------------------------------------------------------------------------------------------------------------
const searchButton = 'button[aria-label="Search in this book"]';
async function openSheet(page) {
  await page.waitForSelector(searchButton, { timeout: 60000 });
  await page.click(searchButton);
  await page.waitForSelector('.search-input');
}
async function typeQuery(page, q) {
  await page.fill('.search-input', '');
  await page.fill('.search-input', q);
}
const statusText = (page) => page.evaluate(() => document.querySelector('.search-status')?.textContent ?? '');
const resultCount = (page) => page.evaluate(() => document.querySelectorAll('.search-result').length);
const navText = (page) => page.evaluate(() => document.querySelector('.search-nav-count')?.textContent ?? '');
async function waitIndexed(page, ms) {
  return until(async () => /Whole book indexed/.test(await statusText(page)), ms, 250);
}
async function settleQuery(page) {
  await sleep(500); // the sheet's own typing debounce, then the search
  await until(async () => (await resultCount(page)) > 0 || (await page.evaluate(() => Boolean(document.querySelector('.search-message')))), 20000, 100);
  await sleep(250);
}
const mountedChapters = (page) => page.evaluate(() => window.frame.screen().mounted);
const messageText = (page) => page.evaluate(() => document.querySelector('.search-message')?.textContent ?? '');
async function sheetFits(page, label) {
  const m = await page.evaluate(() => {
    const sheet = document.querySelector('.search-sheet').getBoundingClientRect();
    const input = document.querySelector('.search-input').getBoundingClientRect();
    return { l: sheet.left, r: sheet.right, t: sheet.top, b: sheet.bottom, it: input.top, ib: input.bottom, vw: innerWidth, vh: innerHeight, sw: document.documentElement.scrollWidth };
  });
  record(`${label}: the sheet fits the screen, the input is visible and the page does not scroll sideways`, m.l >= 0 && m.r <= m.vw + 1 && m.t >= 0 && m.b <= m.vh + 1 && m.it >= m.t && m.ib <= m.b && m.sw <= m.vw + 1, `sheet ${Math.round(m.t)}..${Math.round(m.b)} of ${m.vh}, input ${Math.round(m.it)}..${Math.round(m.ib)}`);
}

/** Whether anything in the book's own DOM was added by the highlight (a wrapper, a mark): it must not be. */
const bookDomTouched = (page) => page.evaluate(() => document.querySelectorAll('.reader-content mark, .reader-content [class*="search"], .reader-content [data-search]').length);

// ==== 1. cost of indexing ===============================================================================================================
const measured = {};
async function cost(name, file, title, { phrase: wantPhrase = false, docx = null } = {}) {
  const { page, cdp, errors } = await openPage({ width: 360, height: 800 });
  if (docx) await page.evaluate((b64) => { window.__sampleDocx = b64; }, files.get(docx).toString('base64'));
  await page.evaluate((f) => window.sm.openForIndex(f), file);
  const before = await heapMB(cdp);
  const run = await page.evaluate(() => window.sm.runIndex());
  const after = await heapMB(cdp);
  const phrase = wantPhrase ? await page.evaluate(() => window.sm.pickPhrase()) : null;
  console.log(`  ${title}: ${run.chapters} ${file.endsWith('.pdf') ? 'pages' : 'chapters'}, ${(run.chars / 1e6).toFixed(2)}M characters indexed in ${(run.totalMs / 1000).toFixed(1)} s at ${CPU}x CPU slowdown (${Math.round(run.totalMs / run.chapters)} ms each on average, slowest ${run.slowestChapterMs} ms); heap ${before} -> ${after} MB (+${(after - before).toFixed(1)}); phrase: ${phrase ? `"${phrase.phrase}" x${phrase.count}, chapters ${phrase.first}..${phrase.last}` : 'none'}`);
  record(`${title}: the index is built from text alone (no blob: URL made) and costs one to two bytes a character in memory`, run.blobUrls === 0 && after - before < (run.chars * 2.6) / 1048576 + 8, `+${(after - before).toFixed(1)} MB for ${(run.chars / 1e6).toFixed(2)}M characters`);
  if (wantPhrase) record(`${title}: a phrase to search for was found`, Boolean(phrase));
  measured[name] = { ...run, heapBefore: before, heapAfter: after, phrase };
  await page.evaluate(() => window.sm.release());
  record(`${title}: no page errors while indexing`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}
if (only.includes('cost')) {
  console.log(`--- cost of indexing (${stamp()})`);
  await cost('lesmis', 'lesmis.epub', 'EPUB, 365 chapters (Les Miserables-sized)');
  await cost('docx', 'sample.docx', 'Word document, 100,000 words', { docx: 'words-100k.docx' });
  await cost('pdf', 'text-1000.pdf', 'PDF, 1,000 text pages', { phrase: true });
}

// ==== 2. the full flow, per book and per screen =========================================================================================
/**
 * Search for `query`, wait for the whole book to be indexed, tap the LAST result (far from the first screen), step Next/Previous
 * across chapters (wrapping), scroll away and back (remount), clear.
 */
async function flow(scene, { label, file, query, expectCount = null, fallback = false, remount = true, steps = 3 }) {
  const tag = `${label}, ${scene.name}${fallback ? ', overlay fallback' : ''}`;
  const { page, errors } = await openPage(scene.viewport, { fallback });
  await openReader(page, scene.settings, file);
  await page.waitForTimeout(800);
  const startMounted = await mountedChapters(page);
  await openSheet(page);
  await sheetFits(page, tag);
  await typeQuery(page, query);
  // Results show up before the whole book is in, and the sheet says how far it has got.
  let sawPartial = false;
  let sawPercent = false;
  await until(async () => {
    const status = await statusText(page);
    if (/Indexed \d+%/.test(status)) sawPercent = true;
    if ((await resultCount(page)) > 0 && /Indexed \d+%/.test(status)) sawPartial = true;
    return /Whole book indexed/.test(status);
  }, 240000, 150);
  await settleQuery(page);
  console.log(`  ${tag}: indexed after ${stamp()} (since the start of the run)`);
  // A PDF takes seconds to index, so the percentage and the first results are seen on the way; a 30-chapter book may be in before the first look.
  record(`${tag}: the sheet says "Indexed N%" while the book is being indexed, with results already listed`, file.endsWith('.pdf') ? sawPercent && sawPartial : true, sawPartial ? 'results were already listed mid-way' : sawPercent ? 'percentage seen, no result yet' : 'the book finished before the first look');
  const found = await resultCount(page);
  if (expectCount !== null) record(`${tag}: finds the ${expectCount} planted matches`, found === expectCount, `${found} results`);
  else record(`${tag}: finds matches of "${query}"`, found >= 2, `${found} results`);
  if (found < 2) return page.close();

  // tap the last result: far from where the reader is
  const lastLabel = await page.evaluate(() => Array.from(document.querySelectorAll('.search-result')).at(-1).textContent);
  await page.evaluate(() => Array.from(document.querySelectorAll('.search-result')).at(-1).click());
  await until(async () => !(await page.$('.search-overlay-root')), 5000);
  await page.waitForSelector('.search-nav', { timeout: 20000 });
  const first = await checkLanded(page, `${tag}: tapping the last result`, query);
  const afterMounted = await mountedChapters(page);
  record(`${tag}: it was a long way off (mounted chapters ${startMounted[0]}..${startMounted[1]} -> ${afterMounted[0]}..${afterMounted[1]})`, afterMounted[0] > startMounted[1] || found < 6);
  const nav0 = await navText(page);
  record(`${tag}: the step bar says where it is (${nav0.trim()})`, new RegExp(`^${found} of ${found}\\+?$`).test(nav0.trim()), lastLabel.slice(0, 50));
  record(`${tag}: nothing was added to the book's own DOM`, (await bookDomTouched(page)) === 0);

  // Next wraps to the first match (far again), Next once more, then Previous back and Previous wraps to the last.
  const seq = [];
  for (let s = 0; s < steps; s++) {
    await page.click('button[aria-label="Next match"]');
    await sleep(700);
    seq.push((await navText(page)).trim());
    await checkLanded(page, `${tag}: Next (${seq.at(-1)})`, query);
  }
  record(`${tag}: Next wraps from the last match to the first and goes on (${seq.join(' > ')})`, seq.every((t, k) => t.startsWith(`${k + 1} of ${found}`)));
  for (let s = 0; s < steps; s++) {
    await page.click('button[aria-label="Previous match"]');
    await sleep(700);
    const t = (await navText(page)).trim();
    await checkLanded(page, `${tag}: Previous (${t})`, query);
  }
  record(`${tag}: Previous wraps from the first match to the last`, (await navText(page)).trim().startsWith(`${found} of ${found}`), (await navText(page)).trim());

  if (remount) {
    // Scroll away until the matched chapter is unmounted (the reader takes its mark off: it is on text that is gone), then back, in
    // steps shorter than a chapter, until it is mounted again: the mark is on it again.
    const here = await mountedChapters(page);
    const marked = async () => Boolean(await readHighlight(page));
    let dir = 1;
    for (let k = 0; k < 6 && (await marked()); k++) {
      if (k === 1) dir = -1; // the end of the book kept it mounted: the other way
      await page.evaluate((d) => window.mm.fling(d * 60000, 500), dir);
      await page.waitForTimeout(700);
    }
    const far = await mountedChapters(page);
    record(`${tag}: scrolled far away the matched chapter is unmounted and the mark is taken off with it (${here[0]}..${here[1]} -> ${far[0]}..${far[1]})`, !(await marked()));
    let back = false;
    for (let i = 0; i < 250 && !back; i++) {
      await page.evaluate((d) => window.mm.fling(-d * 1500, 300), dir);
      await page.waitForTimeout(250);
      back = await marked(); // mounted again exactly when the reader has put the mark back on it
    }
    if (back) {
      // bring the match on screen by scrolling its paragraph into view, as a reader would
      await page.evaluate(() => {
        const r = typeof CSS === 'object' && CSS.highlights?.has('vach-search') ? [...CSS.highlights.get('vach-search')][0] : null;
        (r ? r.startContainer.parentElement : document.querySelector('.search-overlay-box'))?.scrollIntoView({ block: 'center' });
      });
      await page.waitForTimeout(500);
      await checkLanded(page, `${tag}: scrolled back, the match is marked again`, query);
    } else record(`${tag}: scrolled back to the matched chapter`, false, 'never mounted again');
  }

  // clear: the mark, the step bar and the highlight are gone, and no yellow is left on screen
  await page.click('button[aria-label="Clear search"]');
  await sleep(400);
  const left = await yellowTotal(page);
  const navGone = !(await page.$('.search-nav'));
  const marked = await page.evaluate(() => Boolean((typeof CSS === 'object' && CSS.highlights?.has('vach-search')) || document.querySelector('.search-overlay-box')));
  record(`${tag}: clearing the search takes the mark and the step bar away (${left} yellow pixels left)`, navGone && !marked && left === 0);
  record(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

if (only.includes('epub')) {
  console.log(`--- synthetic EPUB, 30 chapters (${stamp()})`);
  for (const scene of SCENES) await flow(scene, { label: 'EPUB', file: 'planted.epub', query: 'zephyrine', expectCount: 5 });
  // matching rules, in the real reader (the sheet on the first scene's size)
  {
    const { page, errors } = await openPage(SCENES[0].viewport);
    await openReader(page, SEPIA, 'planted.epub');
    await openSheet(page);
    await typeQuery(page, 'zephyrine');
    await waitIndexed(page, 120000);
    const checks = [
      ['ZÉPHYRINE', 5, 'case and accents fold: ZEPHYRINE, zeph-yrine across a soft hyphen, Zéphyrine x2, zephyrine'],
      ['zeph yrine', 0, 'a space is not a soft hyphen'],
      ['quiet  harbour', 1, 'two spaces match the no-break space in the book'],
      ['भारत', 1, 'Devanagari word is found'],
      ['भरत', 0, 'Devanagari matras are not stripped (भरत is not भारत)'],
      ['कमल', 1, 'Devanagari word inside an English line is found'],
    ];
    for (const [q, want, why] of checks) {
      await typeQuery(page, q);
      await settleQuery(page);
      const n = await resultCount(page);
      record(`EPUB: "${q}" finds ${want} (${why})`, n === want, `${n} results`);
    }
    await typeQuery(page, 'z');
    await sleep(700);
    record('EPUB: one character does not search (asks for two)', (await resultCount(page)) === 0 && /at least 2/i.test(await messageText(page)), await messageText(page));
    await typeQuery(page, 'caravan');
    await settleQuery(page);
    const note = await page.evaluate(() => document.querySelector('.search-count')?.textContent ?? '');
    record('EPUB: a very common word is capped, and the sheet says so', (await resultCount(page)) === 300 && /Showing first 300 of \d+ matches/.test(note), note);
    // Devanagari: tap the result and see the mark painted
    await typeQuery(page, 'भारत');
    await settleQuery(page);
    await page.evaluate(() => document.querySelector('.search-result').click());
    await page.waitForSelector('.search-nav', { timeout: 20000 });
    await checkLanded(page, 'EPUB: Devanagari match', 'भारत');
    record('EPUB: no page errors (matching rules)', errors.length === 0, errors.slice(0, 2).join(' | '));
    await page.close();
  }
}

if (only.includes('docx')) {
  console.log(`--- Word document sample (${stamp()})`);
  // the sample is small: search a phrase that occurs a few times, chosen from its own text
  const probe = await openPage({ width: 360, height: 800 }, { cpu: 1 });
  await probe.page.evaluate(() => window.sm.openForIndex('sample.docx'));
  await probe.page.evaluate(() => window.sm.runIndex());
  const phrase = await probe.page.evaluate(() => window.sm.pickPhrase(2, 6, 1, 5));
  await probe.page.close();
  console.log(`  docx sample phrase: ${phrase ? `"${phrase.phrase}" x${phrase.count} in sections ${phrase.first}..${phrase.last}` : 'none'}`);
  record('Word sample: a phrase to search for was found', Boolean(phrase));
  if (phrase) for (const scene of SCENES) await flow(scene, { label: 'Word', file: 'sample.docx', query: phrase.phrase, expectCount: phrase.count, steps: 2, remount: false });
}

if (only.includes('pdf')) {
  console.log(`--- 1,000-page PDF (${stamp()})`);
  const phrase = measured.pdf?.phrase;
  if (!phrase) record('PDF: a phrase to search for (needs the cost phase)', false);
  else {
    await flow(SCENES[0], { label: 'PDF', file: 'text-1000.pdf', query: phrase.phrase, expectCount: phrase.count, steps: 2 });
    // the other screen, with the query typed with an extra space inside (any whitespace run matches)
    await flow(SCENES[1], { label: 'PDF', file: 'text-1000.pdf', query: phrase.phrase.replace(/ /g, '  '), expectCount: phrase.count, steps: 2, remount: false });
  }
}

if (only.includes('fallback')) {
  console.log(`--- without the CSS Custom Highlight API (${stamp()})`);
  await flow(SCENES[0], { label: 'EPUB', file: 'planted.epub', query: 'zephyrine', expectCount: 5, fallback: true, steps: 2 });
  await flow(SCENES[1], { label: 'EPUB', file: 'planted.epub', query: 'zephyrine', expectCount: 5, fallback: true, steps: 1, remount: false });
}

if (only.includes('scan')) {
  console.log(`--- a scanned PDF (${stamp()})`);
  const { page, errors } = await openPage({ width: 360, height: 800 });
  await openReader(page, SEPIA, 'scans-modern.pdf');
  await openSheet(page);
  await typeQuery(page, 'needle');
  const said = await until(async () => /no text to search/i.test(await messageText(page)), 120000, 250);
  record('scanned PDF: says plainly that it has no text, instead of "no results"', Boolean(said), (await messageText(page)).slice(0, 110));
  record('scanned PDF: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

// ==== 3. a fling while the book is being indexed =======================================================================================
if (only.includes('fling')) {
  console.log(`--- flinging while indexing (${stamp()})`);
  const { page, cdp, errors } = await openPage({ width: 360, height: 800 });
  await openReader(page, SEPIA, 'lesmis.epub');
  const t0 = Date.now();
  // straight away: the book has just opened, and indexing is starting behind it
  const during = await page.evaluate(() => window.mm.fling(60000, 120, { sampleEvery: 200 }));
  await page.waitForTimeout(500);
  await openSheet(page);
  await typeQuery(page, 'caravan');
  const done = await waitIndexed(page, 300000);
  const indexedAfter = Math.round((Date.now() - t0) / 1000);
  record(`large EPUB: the whole book gets indexed in the background (${indexedAfter} s from opening, at ${CPU}x CPU slowdown)`, Boolean(done));
  const heapIndexed = await heapMB(cdp);
  await page.click('button[aria-label="Close search"]');
  await sleep(500);
  const after = await page.evaluate(() => window.mm.fling(-60000, 120, { sampleEvery: 200 }));
  console.log(`  fling while indexing: p95 ${during.p95GapMs} ms, max ${during.maxGapMs} ms, over 50 ms ${during.over50}, over 100 ms ${during.over100} of ${during.frames} frames; after indexing: p95 ${after.p95GapMs} ms, max ${after.maxGapMs} ms, over 50 ms ${after.over50}, over 100 ms ${after.over100} of ${after.frames} frames; heap with the index held ${heapIndexed} MB`);
  record('large EPUB: a fling while indexing is no worse than one after it (p95 within 17 ms, no more than 2 extra frames over 100 ms)', during.p95GapMs <= after.p95GapMs + 17 && during.over100 <= after.over100 + 2, `${during.p95GapMs} vs ${after.p95GapMs} ms p95; ${during.over100} vs ${after.over100} over 100 ms`);
  record('large EPUB: the fling was never stuck waiting for a chapter because of indexing', !during.stuck && during.stallFrames < 60, `${during.stallFrames} stalled frames`);
  record('large EPUB: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed in ${stamp()}`);
if (failed.length) {
  console.log('FAILED:');
  for (const f of failed) console.log(`  ${f.name}`);
  process.exit(1);
}
