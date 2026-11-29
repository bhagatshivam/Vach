#!/usr/bin/env node
// PDF M2b spike (pictures on text pages) in headless Chromium: the REAL reader, REAL pdf.js, the generated fixtures
// (scripts/verify/gen-m2b-pdfs.mjs: reportlab, Chromium print-to-PDF, LibreOffice; one case per page). For every fixture page, at
// 360x800 sepia and 780x360 night, checks what is PAINTED and in the DOM:
//   place     the figure is between the right blocks (reading order), painted in its own colour, not over any text, inside the
//             screen's width, with its aspect ratio; the lightbox opens on it and shows the picture
//   fallback  the page is shown rasterized (figure.pdf-page-mixed), painted non-blank with the picture's colour in it, never
//             counted as a scanned page, and no half-placed figure
//   skip      nothing changed: the page is its text only, in order
// and, with M2b on against off: the search text of every page is identical, the text blocks (what saved reading positions count)
// are identical on every page that is not a fallback, no blob: URL outlives the book.
//
//   node scripts/verify/gen-m2b-pdfs.mjs && node scripts/verify/pdf-m2b-chromium.mjs        (ONLY=pages,cost to pick)
//
// CPU_SLOWDOWN (default 4). Reports the share of qualifying pages placed right / fell back / wrong.

import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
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
  console.log('SKIPPED: Playwright is not installed here, so there is no headless Chromium to check against.');
  process.exit(0);
}
const only = (process.env.ONLY ?? 'pages,cost,long,search').split(',');
/** What a page that cannot be placed becomes: 'text' (the default: its reflowed text, as before) or 'raster' (the rasterized page). */
const POLICY = process.env.M2B_POLICY === 'raster' ? 'raster' : 'text';
const CPU = Number(process.env.CPU_SLOWDOWN ?? 4);
const cache = join(repo, 'node_modules/.cache/vach-bench');
const fixtures = join(cache, 'm2b');
const generators = ['reportlab', 'chromium', 'libreoffice', 'extra-reportlab', 'extra-chromium', 'extra-libreoffice', 'textbook', 'logo'].filter((g) => existsSync(join(fixtures, `${g}.json`)) && (!process.env.GENS || process.env.GENS.split(',').includes(g)));
if (generators.length === 0) {
  console.log('SKIPPED: no fixtures - run node scripts/verify/gen-m2b-pdfs.mjs first.');
  process.exit(0);
}

const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const outDir = join(cache, 'verify-m2b');
const stub = (pattern, file) => ({ name: `stub-${file}`, enforce: 'pre', resolveId: (source) => (pattern.test(source) ? join(here, file) : null) });
await build({
  root: repo,
  configFile: false,
  logLevel: 'error',
  plugins: [stub(/(^|\/)docxFile(\.ts)?$/, 'docxFileStub.ts'), stub(/(^|\/)libraryFolder(\.ts)?$/, 'libraryFolderStub.ts'), stub(/(^|\/)fileBridge(\.ts)?$/, 'fileBridgeRangeStub.ts'), react()],
  worker: { format: 'es' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir, emptyOutDir: true, minify: false, cssCodeSplit: false, lib: { entry: join(here, 'm2b-entry.tsx'), name: 'vachM2b', formats: ['iife'], fileName: () => 'm2b-entry.js' } },
});
const script = readFileSync(join(outDir, 'm2b-entry.js'), 'utf8');
const css = readdirSync(outDir).filter((n) => n.endsWith('.css')).map((n) => readFileSync(join(outDir, n), 'utf8')).join('\n');

const files = new Map();
const manifests = {};
for (const g of generators) {
  manifests[g] = JSON.parse(readFileSync(join(fixtures, `${g}.json`), 'utf8'));
  files.set(manifests[g].file, readFileSync(join(fixtures, manifests[g].file)));
}
if (existsSync(join(cache, 'pdf/text-1000.pdf'))) files.set('text-1000.pdf', readFileSync(join(cache, 'pdf/text-1000.pdf')));
if (existsSync(join(fixtures, 'm2b-long.pdf'))) files.set('m2b-long.pdf', readFileSync(join(fixtures, 'm2b-long.pdf')));
const COLORS = { fig3: [255, 225, 25], fig4: [170, 110, 40], fig9: [128, 0, 0], fig10: [0, 0, 160], fig12: [128, 128, 0], fig13: [250, 150, 190], fig1: [230, 25, 75], fig2: [60, 180, 75], fig5: [0, 130, 200], fig6: [245, 130, 48], fig7: [145, 30, 180], fig8: [240, 50, 230], fig11a: [210, 245, 60], fig11b: [0, 128, 128], photo: [200, 120, 40], alpha: [30, 144, 255], cmyk: [255, 127, 0], gray: [128, 128, 128], palette: [255, 0, 255], scan75: [245, 245, 235] };
const TOLERANCE = { photo: 0.15, cmyk: 0.3, gray: 0.12 };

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
const perGenerator = {};
const tally = { place: { right: 0, wrong: 0 }, fallback: { right: 0, wrong: 0 }, skip: { right: 0, wrong: 0 }, missed: 0 };
const failures = [];
const record = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push({ name, detail });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const stamp = () => `${Math.round((Date.now() - T0) / 1000)}s`;

async function openPage(viewport, { cpu = CPU, enable = process.env.M2B_OFF !== '1' } = {}) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true });
  const cdp = await page.context().newCDPSession(page);
  if (cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  await serve(page);
  await page.goto('http://vach.test/');
  await page.addStyleTag({ content: css });
  await page.evaluate(() => Object.assign(window, { __sampleEpub: '', __sampleDocx: '' }));
  await page.addScriptTag({ content: script });
  await page.evaluate(([on, policy]) => { window.m2b.enable(on); window.m2b.policy(policy); }, [enable, POLICY]);
  return { page, cdp, errors };
}

// ---- reading the screen ----------------------------------------------------------------------------------------------------------------------
/** Identify each mounted chapter's page number: from its raster placeholder id, or from the first marker of the fixture page. */
const PAGE_TAG = `
  (markersByPage) => {
    const chapters = Array.from(document.querySelectorAll('.reader-content > .chapter'));
    const found = [];
    for (const el of chapters) {
      let no = null;
      const fig = el.querySelector('figure.pdf-page');
      if (fig) no = Number(/pdf-page-(\\d+)/.exec(fig.id)?.[1]);
      else {
        const text = el.textContent ?? '';
        for (const [page, markers] of Object.entries(markersByPage)) if (markers.some((m) => text.includes(m + ':') || text.includes(m + ' '))) { no = Number(page) + 1; break; }
      }
      if (no) { el.dataset.m2bPage = String(no); found.push(no); }
    }
    return found;
  }`;
const markersOf = (manifest) => Object.fromEntries(manifest.pages.map((p, i) => [i, p.order.filter((t) => !t.startsWith('FIG:'))]));

async function showPage(page, manifest, k) {
  const markers = markersOf(manifest);
  for (let step = 0; step < 400; step++) {
    const found = await page.evaluate(`(${PAGE_TAG})(${JSON.stringify(markers)})`);
    const have = found.includes(k + 1);
    if (have) {
      await page.evaluate((n) => document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"]`).scrollIntoView({ block: 'start' }), k + 1);
      await sleep(250);
      return true;
    }
    const min = Math.min(...found, 9999);
    const dir = found.length === 0 || k + 1 > min ? 1 : -1;
    await page.evaluate((d) => window.scrollBy({ top: d * window.innerHeight * 0.6, behavior: 'instant' }), dir);
    await sleep(200);
  }
  return false;
}

/** The blocks of a mounted page in order: markers of text blocks and a FIG token per figure, with each figure's geometry. */
const READ_PAGE = `
  (no, markers) => {
    const chapter = document.querySelector('.reader-content > .chapter[data-m2b-page="' + no + '"]');
    const order = [];
    const rects = [];
    const figures = [];
    for (const child of Array.from(chapter.children)) {
      const r = child.getBoundingClientRect();
      if (child.matches('figure.pdf-figure')) {
        const img = child.querySelector('img');
        order.push('FIG');
        figures.push({ rect: { left: r.left, top: r.top + scrollY, right: r.right, bottom: r.bottom + scrollY }, img: img ? { nw: img.naturalWidth, nh: img.naturalHeight, w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, complete: img.complete } : null });
        continue;
      }
      rects.push({ left: r.left, top: r.top + scrollY, right: r.right, bottom: r.bottom + scrollY });
      const text = child.textContent ?? '';
      for (const m of markers) if (text.includes(m)) order.push(m);
    }
    return { order, rects, figures, mixed: Boolean(chapter.querySelector('figure.pdf-page-mixed')), scanned: Boolean(chapter.querySelector('figure.pdf-page:not(.pdf-page-mixed)')), figureCount: chapter.querySelectorAll('figure.pdf-figure').length, vw: innerWidth };
  }`;

const grab = async (page) => (await page.screenshot({ type: 'png' })).toString('base64');
/** Share of the pixels in `rects` (CSS px, viewport coordinates) that are within `tol` of the colour (compared by hue, so a dimming filter does not matter). */
async function colourShare(page, rects, colour, tol = 0.07) {
  const png = await grab(page);
  return page.evaluate(async ([data, list, target, tolerance, dpr]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const unit = (r, g, b) => { const n = Math.hypot(r, g, b) || 1; return [r / n, g / n, b / n]; };
    const t = unit(...target);
    let hit = 0, all = 0;
    for (const r of list) {
      const x = Math.max(0, Math.round(r.left * dpr)), y = Math.max(0, Math.round(r.top * dpr));
      const w = Math.max(1, Math.min(img.width - x, Math.round((r.right - r.left) * dpr))), h = Math.max(1, Math.min(img.height - y, Math.round((r.bottom - r.top) * dpr)));
      if (w <= 0 || h <= 0) continue;
      const d = ctx.getImageData(x, y, w, h).data;
      for (let i = 0; i < d.length; i += 4) {
        const u = unit(d[i], d[i + 1], d[i + 2]);
        if (Math.hypot(u[0] - t[0], u[1] - t[1], u[2] - t[2]) < tolerance && d[i] + d[i + 1] + d[i + 2] > 60) hit++;
      }
      all += d.length / 4;
    }
    return hit / Math.max(1, all);
  }, [png, rects, colour, tol, 2.75]);
}
const viewportRect = (r, scrollY) => ({ left: r.left, right: r.right, top: r.top - scrollY, bottom: r.bottom - scrollY });

const arraysEqual = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ==== 1. every fixture page, in the reader ===================================================================================================
const SCENES = [
  { name: '360x800 sepia', viewport: { width: 360, height: 800 }, settings: { theme: 'sepia' } },
  { name: '780x360 night', viewport: { width: 780, height: 360 }, settings: { theme: 'night' } },
];
if (only.includes('pages')) {
  for (const scene of SCENES) {
    for (const g of generators) {
      const manifest = manifests[g];
      console.log(`--- ${g}, ${scene.name} (${stamp()})`);
      const { page, errors } = await openPage(scene.viewport);
      await page.evaluate(([s, f]) => window.mm.openTimed(s, f), [scene.settings, manifest.file]);
      await sleep(500);
      let lightboxDone = false;
      for (let k = 0; k < manifest.pages.length; k++) {
        const want = manifest.pages[k];
        const tag = `${g} p${k + 1} ${want.case} @ ${scene.name}`;
        if (!(await showPage(page, manifest, k))) {
          record(`${tag}: the page is mounted`, false, 'never came up');
          tally[want.expect === 'either' ? 'place' : want.expect].wrong++;
          continue;
        }
        const markers = want.order.filter((t) => !t.startsWith('FIG:'));
        const info = await page.evaluate(`(${READ_PAGE})(${k + 1}, ${JSON.stringify(markers)})`);
        const expectedOrder = want.order.map((t) => (t.startsWith('FIG:') ? 'FIG' : t));
        // the first pages of a book with a repeated logo may or may not still show it: they are judged as what they turned out to be
        const expect = want.expect === 'either' ? (info.figureCount > 0 ? 'place' : 'fallback') : want.expect;
        const count = (kind, ok) => {
          tally[kind][ok ? 'right' : 'wrong']++;
          if (scene === SCENES[0]) { const row = (perGenerator[g] ??= { placed: 0, textOnly: 0, unchanged: 0, wrong: 0 }); if (!ok) row.wrong++; else if (kind === 'place') row.placed++; else if (kind === 'fallback') row.textOnly++; else row.unchanged++; }
        };
        if (expect === 'skip') {
          const ok = !info.mixed && info.figureCount === 0 && arraysEqual(info.order, expectedOrder);
          record(`${tag}: no qualifying picture - the page is its text, as before`, ok, ok ? '' : `got ${JSON.stringify(info.order)} mixed=${info.mixed} figures=${info.figureCount}`);
          count('skip', ok);
        } else if (POLICY === 'text' && (expect === 'fallback' || (expect === 'place' && info.figureCount === 0))) {
          // ambiguous: the page keeps the reflowed text it has always had - no picture, no rasterized page, not a scanned page, the text there to read
          const missed = expect === 'place';
          if (missed) tally.missed++;
          const present = markers.every((m) => info.order.includes(m));
          const readable = await page.evaluate((n) => { const p = document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"] p`); return p ? parseFloat(getComputedStyle(p).fontSize) : 0; }, k + 1);
          const ok = info.figureCount === 0 && !info.mixed && !info.scanned && present && readable >= 14;
          record(`${tag}: ${missed ? 'placement missed' : 'ambiguous'} - the page keeps its reflowed text (no picture, not rasterized, not scanned, text at ${readable}px)`, ok, ok ? '' : `figures=${info.figureCount} mixed=${info.mixed} scanned=${info.scanned} markers present=${present} order=${JSON.stringify(info.order)}`);
          if (!missed) count('fallback', ok); else if (!ok) tally.place.wrong++;
        } else if (expect === 'fallback' || (expect === 'place' && info.mixed)) {
          const missed = expect === 'place';
          if (missed) tally.missed++;
          // painted: the rasterized page appears, not blank, with the picture's colour in it
          let ready = false;
          for (let i = 0; i < 120 && !ready; i++) {
            ready = await page.evaluate((n) => { const img = document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"] figure.pdf-page-mixed img`); return Boolean(img && img.getAttribute('src') && img.complete && img.naturalWidth > 1); }, k + 1);
            if (!ready) await sleep(250);
          }
          const rect = await page.evaluate((n) => { const r = document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"] figure.pdf-page-mixed`)?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; }, k + 1);
          let colourOk = true;
          let detail = '';
          if (ready && rect) {
            const vis = { left: rect.left, right: rect.right, top: Math.max(0, rect.top), bottom: Math.min(rect.bottom, scene.viewport.height) };
            if (want.figs.length > 0) {
              // the picture is painted somewhere in the part of the page on screen (the page is taller than the screen: scroll to find it)
              let best = 0;
              for (let step = 0; step < 12 && best < 0.0012; step++) {
                const here = await page.evaluate((n) => { const r = document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"] figure.pdf-page-mixed`).getBoundingClientRect(); return { left: r.left, right: r.right, top: Math.max(0, r.top), bottom: Math.min(r.bottom, innerHeight) }; }, k + 1);
                for (const f of want.figs) best = Math.max(best, f === 'scan75' ? 1 : await colourShare(page, [here], COLORS[f], TOLERANCE[f] ?? 0.07));
                if (best < 0.0012) { await page.evaluate(() => window.scrollBy({ top: innerHeight * 0.7, behavior: 'instant' })); await sleep(900); }
              }
              colourOk = best >= 0.0012;
              detail = `${(best * 100).toFixed(1)}% of the page in view is the picture's colour`;
            } else detail = 'painted';
            void vis;
          } else colourOk = false;
          const ok = ready && colourOk && info.figureCount === 0 && info.mixed && !info.scanned;
          record(`${tag}: ${missed ? 'placement missed - clean fallback instead' : 'ambiguous'} - shown as the rasterized page, painted, picture visible, not counted as scanned`, ok, ok ? detail : `ready=${ready} mixed=${info.mixed} scanned=${info.scanned} figures=${info.figureCount} ${detail}`);
          if (!missed) count('fallback', ok);
          else if (!ok) tally.place.wrong++;
        } else {
          // place
          const orderOk = arraysEqual(info.order, expectedOrder);
          let ready = true;
          let painted = true;
          let overlap = false;
          let inside = true;
          let aspect = true;
          const paintDetail = [];
          for (let f = 0; f < want.figs.length; f++) {
            // bring the figure to the middle of the screen (the reader loads a picture as it comes near), wait for the picture, look at it
            await page.evaluate(([n, idx]) => document.querySelectorAll(`.reader-content > .chapter[data-m2b-page="${n}"] figure.pdf-figure`)[idx]?.scrollIntoView({ block: 'center' }), [k + 1, f]);
            let again = null;
            let loaded = false;
            for (let i = 0; i < 100 && !loaded; i++) {
              await sleep(200);
              again = await page.evaluate(`(${READ_PAGE})(${k + 1}, ${JSON.stringify(markers)})`);
              const fig = again.figures[f];
              loaded = Boolean(fig && fig.img && fig.img.complete && fig.img.nw > 1);
            }
            if (!loaded) ready = false;
            const fig = again.figures[f];
            if (!fig) { painted = false; continue; }
            const sy = await page.evaluate(() => window.scrollY);
            const vr = viewportRect(fig.rect, sy);
            const share = await colourShare(page, [{ left: vr.left, right: vr.right, top: Math.max(0, vr.top), bottom: Math.min(scene.viewport.height, vr.bottom) }], COLORS[want.figs[f]], TOLERANCE[want.figs[f]] ?? 0.07);
            paintDetail.push(`${want.figs[f]} ${(share * 100).toFixed(0)}%`);
            if (share < 0.3) painted = false;
            for (const r of again.rects) if (fig.rect.left < r.right - 1 && fig.rect.right > r.left + 1 && fig.rect.top < r.bottom - 1 && fig.rect.bottom > r.top + 1) overlap = true;
            if (fig.rect.left < -1 || fig.rect.right > again.vw + 1) inside = false;
            if (fig.img && fig.img.nw > 0 && Math.abs(fig.img.w / fig.img.h - fig.img.nw / fig.img.nh) > 0.03 * (fig.img.nw / fig.img.nh)) aspect = false;
          }
          const fresh = await page.evaluate(`(${READ_PAGE})(${k + 1}, ${JSON.stringify(markers)})`);
          const ok = orderOk && ready && painted && !overlap && inside && aspect && fresh.figureCount === want.figs.length;
          record(`${tag}: picture${fresh.figureCount > 1 ? 's' : ''} between the right blocks, painted in its own colour, clear of the text, with its aspect ratio`, ok, ok ? paintDetail.join(', ') : `order ${JSON.stringify(info.order)} want ${JSON.stringify(expectedOrder)} ready=${ready} painted=${painted} (${paintDetail.join(', ')}) overlap=${overlap} inside=${inside} aspect=${aspect} figs=${fresh.figureCount}/${want.figs.length}`);
          count('place', ok);
          // the lightbox on the first placed picture of each file
          if (!lightboxDone && fresh.figures.length > 0) {
            lightboxDone = true;
            await page.evaluate((n) => document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"] figure.pdf-figure img`).scrollIntoView({ block: 'center' }), k + 1);
            await sleep(400);
            const box = await page.evaluate((n) => { const r = document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"] figure.pdf-figure img`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, k + 1);
            await page.mouse.click(box.x, box.y);
            // the lightbox shows the picture as it is on the page at once and swaps in the full-detail one when it has been decoded: wait for it to settle
            let opened = false;
            let lastWidth = 0;
            let stable = 0;
            for (let i = 0; i < 80 && stable < 6; i++) {
              const w = await page.evaluate(() => { const img = document.querySelector('.lightbox .lightbox-image'); return img && img.complete ? img.naturalWidth : 0; });
              if (w > 1) opened = true;
              stable = w > 1 && w === lastWidth ? stable + 1 : 0;
              lastWidth = w;
              await sleep(150);
            }
            await sleep(700);
            const lb = await page.evaluate(() => { const img = document.querySelector('.lightbox .lightbox-image'); return img ? { nw: img.naturalWidth, nh: img.naturalHeight } : null; });
            const share = lb ? await colourShare(page, [{ left: 0, top: 0, right: scene.viewport.width, bottom: scene.viewport.height }], COLORS[want.figs[0]], TOLERANCE[want.figs[0]] ?? 0.07) : 0;
            record(`${g} @ ${scene.name}: tapping a placed picture opens the lightbox with the full-detail picture (${lb ? `${lb.nw}x${lb.nh}` : 'none'}, ${(share * 100).toFixed(0)}% of the screen in its colour)`, opened && share > 0.08);
            await page.click('.lightbox-close').catch(() => {});
            await sleep(300);
            record(`${g} @ ${scene.name}: the lightbox closes`, !(await page.$('.lightbox')));
          }
        }
      }
      record(`${g} @ ${scene.name}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
      await page.close();
    }
  }
}

if (only.includes('shots')) {
  mkdirSync('/tmp/p3b', { recursive: true });
  const shots = [['reportlab', 0, 'placed-fig-between'], ['textbook', 0, 'placed-textbook-opener'], ['reportlab', 4, 'fallback-two-column'], ['textbook', 2, 'fallback-margin-notes'], ['reportlab', 3, 'skip-background-text']];
  for (const [g, k, name] of shots) {
    const { page } = await openPage({ width: 360, height: 800 }, { cpu: 1 });
    await page.evaluate(([s, f]) => window.mm.openTimed(s, f), [{ theme: 'sepia' }, manifests[g].file]);
    await sleep(600);
    await showPage(page, manifests[g], k);
    await page.evaluate((n) => document.querySelector(`.reader-content > .chapter[data-m2b-page="${n}"]`).scrollIntoView({ block: 'start' }), k + 1);
    await sleep(2500);
    await page.screenshot({ path: `/tmp/p3b/${name}.png` });
    await page.close();
  }
}
if (only.includes('dbgl')) {
  const { page } = await openPage({ width: 360, height: 800 }, { cpu: 1 });
  const t0 = Date.now();
  const r = await page.evaluate(() => window.m2b.pages('m2b-long.pdf', true, 60));
  const outcomes = {};
  for (const p of r.pages) { const k = p.m2b ? `${p.m2b.outcome}${p.m2b.reason ? ':' + p.m2b.reason : ''}` : 'none'; outcomes[k] = (outcomes[k] ?? 0) + 1; }
  console.log('60 pages in', Date.now() - t0, 'ms', JSON.stringify(outcomes));
  await page.close();
}
if (only.includes('dbg')) {
  const { page } = await openPage({ width: 360, height: 800 });
  const logs = [];
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text().slice(0, 300)}`));
  const manifest = manifests.reportlab;
  await page.evaluate(([s, f]) => window.mm.openTimed(s, f), [{ theme: 'sepia' }, manifest.file]);
  await sleep(800);
  await showPage(page, manifest, 0);
  await page.evaluate(() => document.querySelector('figure.pdf-figure')?.scrollIntoView({ block: 'center' }));
  await sleep(4000);
  console.log(JSON.stringify(await page.evaluate(() => Array.from(document.querySelectorAll('figure.pdf-figure img')).map((i) => ({ src: i.getAttribute('src'), nw: i.naturalWidth, complete: i.complete, w: i.getAttribute('width'), style: i.getAttribute('style') })))));
  console.log(logs.join('\n'));
  await page.close();
}

// ==== 2. M2b on against off: search text, text blocks, blob lifecycle ==============================================================================
if (only.includes('pages')) {
  console.log(`--- M2b on against off (${stamp()})`);
  const { page } = await openPage({ width: 360, height: 800 }, { cpu: 1 });
  for (const g of generators) {
    const manifest = manifests[g];
    const off = await page.evaluate((f) => window.m2b.pages(f, false), manifest.file);
    const on = await page.evaluate((f) => window.m2b.pages(f, true), manifest.file);
    const searchSame = off.pages.every((p, i) => p.search === on.pages[i].search);
    record(`${g}: search text of every page is identical with M2b on and off (${off.pages.length} pages; pictures add and remove no text)`, searchSame);
    // saved reading positions count text blocks: identical on every page that is not rasterized; a rasterized page is one block
    const stable = on.pages.every((p, i) => (POLICY === 'raster' && p.m2b?.outcome === 'fallback') || arraysEqual(p.blocks, off.pages[i].blocks));
    record(`${g}: the text blocks (what saved positions are counted in) are identical on every page${POLICY === 'raster' ? ' that is not shown rasterized' : ''}`, stable);
    if (POLICY === 'text') record(`${g}: a page that cannot be placed is byte for byte the page it was before M2b`, on.pages.every((p, i) => p.m2b?.outcome !== 'fallback' || p.html === off.pages[i].html));
    const fallbackPages = on.pages.filter((p) => p.m2b?.outcome === 'fallback').length;
    const placed = on.pages.filter((p) => p.m2b?.outcome === 'placed').length;
    const figures = on.pages.reduce((n, p) => n + (p.m2b?.outcome === 'placed' ? p.m2b.figures : 0), 0);
    record(`${g}: every blob: URL made for pictures is revoked when the book closes (${on.blobsWhileOpen} live while open, ${on.blobsAfterClose} after; ${placed} placed pages with ${figures} pictures)`, on.blobsAfterClose === 0 && on.blobsWhileOpen <= figures + 1, '');
    const scannedFlag = on.pages.filter((p) => p.m2b?.outcome === 'fallback' && p.kind === 'raster').length;
    record(`${g}: a rasterized text page is never typed as a picture page (the scanned-book notice is not fed by it) (${fallbackPages} fallback pages)`, scannedFlag === 0);
    const reasons = {};
    for (const p of on.pages) if (p.m2b?.outcome === 'fallback') reasons[p.m2b.reason] = (reasons[p.m2b.reason] ?? 0) + 1;
    console.log(`  ${g}: placed ${placed}, fell back ${fallbackPages} ${JSON.stringify(reasons)}`);
  }
  await page.close();
}

// ==== 3. what M2b costs a book that has no pictures ===============================================================================================
if (only.includes('cost') && files.has('text-1000.pdf')) {
  console.log(`--- extraction cost on 1,000 text pages, 200 timed (${stamp()})`);
  const { page } = await openPage({ width: 360, height: 800 });
  const off = await page.evaluate(() => window.m2b.timeExtract('text-1000.pdf', false, 200));
  const on = await page.evaluate(() => window.m2b.timeExtract('text-1000.pdf', true, 200));
  const off2 = await page.evaluate(() => window.m2b.timeExtract('text-1000.pdf', false, 200));
  const on2 = await page.evaluate(() => window.m2b.timeExtract('text-1000.pdf', true, 200));
  const offMs = Math.min(off, off2);
  const onMs = Math.min(on, on2);
  console.log(`  200 text pages at ${CPU}x CPU slowdown: ${offMs} ms without M2b, ${onMs} ms with it (${((onMs / offMs - 1) * 100).toFixed(0)}% more; per page ${(offMs / 200).toFixed(1)} -> ${(onMs / 200).toFixed(1)} ms)`);
  record('text-only PDF: M2b adds at most 60% to the time to extract a page (it reads each page\'s operator list)', onMs <= offMs * 1.6, `${offMs} -> ${onMs} ms for 200 pages`);
  // and the pages that have pictures: what placing them (reading, decoding and encoding each picture) costs per page
  for (const g of generators) {
    const n = manifests[g].pages.length;
    const a = await page.evaluate(([f, c]) => window.m2b.timeExtract(f, false, c), [manifests[g].file, n]);
    const b = await page.evaluate(([f, c]) => window.m2b.timeExtract(f, true, c), [manifests[g].file, n]);
    console.log(`  ${g}: ${n} pages with pictures: ${(a / n).toFixed(0)} ms a page without M2b, ${(b / n).toFixed(0)} ms with it at ${CPU}x CPU slowdown`);
  }
  await page.close();
}


// ==== 4. a long PDF with pictures: bounded mounting, bounded blob URLs, flat memory ==============================================================
if (only.includes('long') && files.has('m2b-long.pdf')) {
  console.log(`--- 200-page PDF with pictures, flung from first to last page and back (${stamp()})`);
  const { page, cdp, errors } = await openPage({ width: 360, height: 800 });
  await page.evaluate(() => {
    const live = new Set();
    const make = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (b) => { const u = make(b); live.add(u); return u; };
    URL.revokeObjectURL = (u) => { live.delete(u); revoke(u); };
    window.__blobLive = () => live.size;
  });
  await page.evaluate(() => window.mm.openTimed({ theme: 'sepia' }, 'm2b-long.pdf'));
  await sleep(1500);
  const heapMB = async () => { await cdp.send('HeapProfiler.collectGarbage'); return Math.round(((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576) * 10) / 10; };
  const heapStart = await heapMB();
  let maxBlobs = 0, maxMounted = 0, maxNodes = 0, maxHeight = 0, travelled = 0, reachedEnd = false, stalls = 0;
  const started = Date.now();
  for (let i = 0; i < 400 && !reachedEnd && Date.now() - started < 9 * 60 * 1000; i++) {
    const r = await page.evaluate(() => window.mm.fling(40000, 500, { sampleEvery: 25 }));
    travelled += r.distance; reachedEnd = r.reachedEnd || r.stuck; maxHeight = Math.max(maxHeight, r.maxPageHeight); maxMounted = Math.max(maxMounted, r.maxMounted); stalls += r.stallFrames;
    const snap = await page.evaluate(() => ({ blobs: window.__blobLive(), nodes: document.getElementsByTagName('*').length, figures: document.querySelectorAll('.pdf-figure').length }));
    maxBlobs = Math.max(maxBlobs, snap.blobs); maxNodes = Math.max(maxNodes, snap.nodes);
    await sleep(250);
  }
  const lastMarker = await page.evaluate(() => window.frame.screen().visible.map((v) => v.text).join(' | '));
  const heapEnd = await heapMB();
  console.log(`  flung ${(travelled / 1e6).toFixed(2)}M px in ${Math.round((Date.now() - started) / 1000)} s: page at most ${(maxHeight / 1e3).toFixed(0)}k px, ${maxNodes} DOM nodes at most, ${maxBlobs} blob: URLs live at most, ${stalls} stalled frames; heap ${heapStart} -> ${heapEnd} MB; on screen at the end: ${lastMarker.slice(0, 80)}`);
  record('long PDF with pictures: the fling reaches the end', reachedEnd && /LONG\w*_(19\d)/.test(lastMarker + ' '), lastMarker.slice(0, 60));
  record('long PDF with pictures: the mounted page stays bounded (at most 1.5M px)', maxHeight <= 1_500_000, `${maxHeight} px`);
  record('long PDF with pictures: DOM nodes stay flat', maxNodes < 900, `${maxNodes} nodes`);
  record('long PDF with pictures: blob: URLs stay bounded by what is mounted (not by the pages passed)', maxBlobs <= 40, `${maxBlobs} live at most over ~170 figures flown past`);
  record('long PDF with pictures: JS heap stays flat', heapEnd < heapStart * 2 + 8, `${heapStart} -> ${heapEnd} MB`);
  // back to the start: in flings; a fling that is stuck at the edge of what is mounted (waiting for a page) is repeated after a pause
  let back = false;
  let stuckTimes = 0;
  const backStart = Date.now();
  for (let i = 0; i < 400 && !back && Date.now() - backStart < 5 * 60 * 1000; i++) {
    const r = await page.evaluate(() => window.mm.fling(-40000, 500, { sampleEvery: 25 }));
    if (r.stuck) stuckTimes++;
    maxBlobs = Math.max(maxBlobs, await page.evaluate(() => window.__blobLive()));
    await sleep(r.stuck ? 1500 : 250);
    back = (await page.evaluate(() => window.frame.screen().visible.some((v) => /LONG_[0-2]:/.test(v.text)))) ;
  }
  const first = await page.evaluate(() => window.frame.screen().visible.map((v) => v.text).join(' | '));
  console.log(`  back to the start: ${Math.round((Date.now() - backStart) / 1000)} s, ${stuckTimes} flings stuck waiting for pages (M2b ${process.env.M2B_OFF === '1' ? 'off' : 'on'})`);
  record('long PDF with pictures: the fling back reaches the first page and blob: URLs stay bounded', back && maxBlobs <= 40, `${maxBlobs} at most; ${first.slice(0, 50)}`);
  record('long PDF with pictures: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

// ==== 5. search over pages that were placed and pages that fell back ===============================================================================
if (only.includes('search')) {
  console.log(`--- search in a PDF with placed and rasterized pages (${stamp()})`);
  const manifest = manifests.reportlab;
  const { page, errors } = await openPage({ width: 360, height: 800 });
  await page.evaluate(([st, f]) => window.mm.openTimed(st, f), [{ theme: 'sepia' }, manifest.file]);
  await sleep(800);
  const find = async (query) => {
    await page.evaluate(() => document.querySelector('button[aria-label="Search in this book"]').click());
    await page.waitForSelector('.search-input');
    await page.fill('.search-input', query);
    for (let i = 0; i < 120; i++) { await sleep(250); if (/Whole book indexed/.test(await page.evaluate(() => document.querySelector('.search-status')?.textContent ?? '')) && (await page.$('.search-result'))) break; }
    return page.evaluate(() => document.querySelectorAll('.search-result').length);
  };
  const yellow = async () => {
    const png = await grab(page);
    return page.evaluate(async (data) => { const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 1] && d[i + 1] > d[i + 2] && d[i] - d[i + 2] > 70) n++; return n; }, png);
  };
  // a text page that was placed (RA3 is on page 1, after the figure)
  let n = await find('RA3');
  record('search finds a word on a page that has a placed picture', n === 1, `${n} results`);
  await page.evaluate(() => document.querySelector('.search-result').click());
  await page.waitForSelector('.search-nav', { timeout: 20000 });
  await sleep(1200);
  record('...and the match is highlighted on the page, painted', (await yellow()) > 200);
  await page.evaluate(() => document.querySelector('button[aria-label="Clear search"]').click());
  await sleep(400);
  // a page that could not be placed (RE3 is on page 5, a two-column page): with the default policy it is the text it always was, so the word is
  // found and highlighted like any other; with the raster policy it is found and the reader is taken to the picture of the page
  n = await find('RE3');
  record(`search finds a word on a page that could not be placed (${POLICY === 'text' ? 'its text as before' : 'the index has its text as before'})`, n === 1, `${n} results`);
  await page.evaluate(() => document.querySelector('.search-result').click());
  await page.waitForSelector('.search-nav', { timeout: 20000 });
  await sleep(2500);
  if (POLICY === 'text') {
    record('...and the match is highlighted on the page, painted', (await yellow()) > 200);
  } else {
    const landed = await page.evaluate(() => { const fig = document.querySelector('figure.pdf-page-mixed'); if (!fig) return null; const r = fig.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight, id: fig.id }; });
    record('...and tapping it takes the reader to that page (rasterized, nothing to highlight), without an error', Boolean(landed) && landed.bottom > 0 && landed.top < landed.vh && /pdf-page-5/.test(landed.id), JSON.stringify(landed));
  }
  record('search over a placed page and a page that could not be placed: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

await browser.close();
const pct = (a, b) => (a + b === 0 ? 'n/a' : `${Math.round((a / (a + b)) * 100)}%`);
console.log(`\nplace    right ${tally.place.right} wrong ${tally.place.wrong} (${pct(tally.place.right, tally.place.wrong)})`);
console.log(`text-only right ${tally.fallback.right} wrong ${tally.fallback.wrong} (${pct(tally.fallback.right, tally.fallback.wrong)})`);
console.log(`missed   ${tally.missed} pages that could have been placed stayed text-only instead (counted in neither right nor wrong above)`);
console.log(`per fixture (first screen; pages placed / text-only / unchanged / wrong), policy ${POLICY}:`);
for (const [name, row] of Object.entries(perGenerator)) console.log(`  ${name.padEnd(16)} ${row.placed} / ${row.textOnly} / ${row.unchanged} / ${row.wrong}`);
console.log(`skip     right ${tally.skip.right} wrong ${tally.skip.wrong} (${pct(tally.skip.right, tally.skip.wrong)})`);
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} checks passed in ${stamp()}`);
if (failed.length) {
  console.log('FAILED:');
  for (const f of failures) console.log(`  ${f.name}\n    ${f.detail}`);
  process.exit(1);
}
