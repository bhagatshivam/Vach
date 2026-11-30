#!/usr/bin/env node
// Accessibility measured in real headless Chromium on the real screens (library, sources sheet, About, reader and its
// settings), in all four themes, at 360x800, 320x640 (320 dp wide) and 780x360 (landscape), at normal size and with all
// text doubled (Android's "largest" font setting, simulated by doubling every font size, boxes untouched):
//   - every control in the app's chrome is at least 48 x 48 CSS px (= dp on a phone)
//   - every piece of text has WCAG AA contrast (4.5:1; 3:1 for large text) against what is behind it, opacity included
//   - no sideways scroll and no control pushed off-screen, also at 320 dp and at 200% text
//   - content clears a status-bar inset and a display cutout
//
//   node scripts/verify/a11y-chromium.mjs [screenshot-dir]      asserts, exit 1 on any failure
//   node scripts/verify/a11y-chromium.mjs --report              prints what fails and always exits 0 (used to measure "before")
//
// Needs Playwright with a Chromium (pre-installed in the Claude Code sandbox). VACH_ROOT overrides the checkout measured
// (a git worktree of an older commit); the harness files themselves always come from this checkout.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(process.env.VACH_ROOT ?? resolve(here, '../..'));
const require = createRequire(join(repo, 'package.json'));
const reportOnly = process.argv.includes('--report');
// For a quick look at one case: --viewport=320x640 --screens=library,sheet --themes=sepia
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]?.split(',');
const shots = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(repo, 'node_modules/.cache/vach-bench/a11y-shots'));
mkdirSync(shots, { recursive: true });

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('SKIPPED: Playwright is not installed here, so there is no headless Chromium to check against.');
  process.exit(0);
}

const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)).default;
const outDir = join(repo, 'node_modules/.cache/vach-bench/verify-a11y');
const stub = (pattern, file) => ({
  name: `stub-${file}`,
  enforce: 'pre',
  resolveId(source) {
    return pattern.test(source) ? join(here, file) : null;
  },
});
await build({
  root: repo,
  configFile: false,
  logLevel: 'warn',
  plugins: [stub(/(^|\/)epubFile(\.ts)?$/, 'epubFileStub.ts'), stub(/(^|\/)libraryFolder(\.ts)?$/, 'a11yLibraryStub.ts'), stub(/(^|\/)pdf(\.ts)?$/, 'pdfStub.ts'), react()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { outDir, emptyOutDir: true, minify: false, cssCodeSplit: false, lib: { entry: join(here, 'a11y-entry.tsx'), name: 'vachA11y', formats: ['iife'], fileName: () => 'a11y-entry.js' } },
});
const script = readFileSync(join(outDir, 'a11y-entry.js'), 'utf8');
const css = readdirSync(outDir).filter((n) => n.endsWith('.css')).map((n) => readFileSync(join(outDir, n), 'utf8')).join('\n');
const sample = readFileSync(join(repo, 'samples/tables-sample.epub')).toString('base64');

const THEMES = {
  sepia: { theme: 'sepia' },
  beige: { theme: 'beige' },
  night: { theme: 'night' },
  custom: { theme: 'custom', customBackground: '#1a2a3a', customText: '#e8f0f8' },
};
const VIEWPORTS = [
  { name: '360x800', width: 360, height: 800, dpr: 2.75 },
  { name: '320x640', width: 320, height: 640, dpr: 2.75 },
  { name: '780x360', width: 780, height: 360, dpr: 2.75 },
];
const SCREENS = ['library', 'sheet', 'empty', 'about', 'about-open', 'reader', 'reader-settings', 'reader-toc', 'reader-search'];

const onlyViewports = arg('viewport');
const onlyScreens = arg('screens');
const onlyThemes = arg('themes');
const browser = await chromium.launch();
let failures = 0;
const record = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : reportOnly ? 'FOUND' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
};
// Same finding on all four themes is one problem, not four: remember which were already listed.
const listed = new Map();
const describe = (key, items, fmt) => {
  const fresh = items.filter((i) => !listed.has(`${key}|${fmt(i)}`));
  fresh.forEach((i) => listed.set(`${key}|${fmt(i)}`, true));
  return items.length ? `${items.length}: ${items.slice(0, 5).map(fmt).join('; ')}${items.length > 5 ? '; ...' : ''}` : '';
};

let aboutMissing = false;
for (const vp of VIEWPORTS.filter((v) => !onlyViewports || onlyViewports.includes(v.name))) {
  const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('http://vach.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div></body></html>' }),
  );
  await page.goto('http://vach.test/');
  await page.addStyleTag({ content: css });
  await page.evaluate((b64) => { window.__sampleEpub = b64; }, sample);
  await page.addScriptTag({ content: script });

  for (const [themeName, settings] of Object.entries(THEMES).filter(([n]) => !onlyThemes || onlyThemes.includes(n))) {
    for (const screen of SCREENS.filter((s) => !onlyScreens || onlyScreens.includes(s))) {
      for (const scale of [1, 2]) {
        const label = `${vp.name} ${themeName} ${screen}${scale === 2 ? ' @200% text' : ''}`;
        const base = { sheet: 'library-books', library: 'library-books', empty: 'library-empty', 'about-open': 'about', 'reader-settings': 'reader', 'reader-toc': 'reader', 'reader-search': 'reader' }[screen] ?? screen;
        const shown = await page.evaluate(([s, st]) => window.a11y.show(s, st, null), [base, settings]);
        if (!shown) {
          aboutMissing = true;
          continue;
        }
        if (screen === 'sheet') await page.evaluate(() => window.a11y.openSheet());
        if (screen === 'about-open') await page.evaluate(() => window.a11y.expandAbout());
        if (screen === 'reader-settings') await page.evaluate(() => window.a11y.openReaderSettings());
        if (screen === 'reader-toc') await page.evaluate(() => window.a11y.openToc());
        if (screen === 'reader-search') await page.evaluate(() => window.a11y.openSearch());
        if (scale === 2) await page.evaluate(() => window.a11y.scaleText(2));
        const [small, contrast, overflow] = await page.evaluate(() => [window.a11y.smallTargets(), window.a11y.lowContrast(), window.a11y.overflow()]);
        if (scale === 1) {
          record(`${label}: every control is at least 48 x 48 dp`, small.length === 0, describe(`small|${screen}`, small, (s) => `${s.what} ${s.w}x${s.h}`));
          record(`${label}: all text has AA contrast`, contrast.length === 0, describe(`contrast|${screen}|${themeName}`, contrast, (c) => `${c.what} ${c.ratio}:1`));
        }
        record(`${label}: no sideways scroll and nothing pushed off-screen`, overflow.page <= 0 && overflow.offscreen.length === 0, overflow.page > 0 || overflow.offscreen.length ? `page +${overflow.page}px; off-screen: ${overflow.offscreen.join(', ')}; furthest: ${overflow.widest}` : '');
        if (scale === 2 && themeName === 'sepia' && (vp.name === '320x640' || screen === 'about-open')) {
          writeFileSync(join(shots, `${vp.name}-${themeName}-${screen}-text200.png`), await page.screenshot({ type: 'png' }));
        }
        if (scale === 1 && themeName === 'night' && vp.name !== '780x360') writeFileSync(join(shots, `${vp.name}-${themeName}-${screen}.png`), await page.screenshot({ type: 'png' }));
      }
    }
  }

  // A status bar and a display cutout: the first control must sit clear of them.
  const insets = vp.name === '780x360' ? { top: 0, bottom: 0, left: 48, right: 0 } : { top: 48, bottom: 24, left: 0, right: 0 };
  for (const screen of ['library-books', 'about', 'reader']) {
    const shown = await page.evaluate(([s, st, ins]) => window.a11y.show(s, st, ins), [screen, THEMES.night, insets]);
    if (!shown) continue;
    const c = await page.evaluate(() => window.a11y.clearance());
    record(`${vp.name} ${screen}: the first control clears the inset (top ${c?.top} >= ${insets.top}, left ${c?.left} >= ${insets.left})`, Boolean(c) && c.top >= insets.top && c.left >= insets.left);
  }
  record(`${vp.name}: no uncaught page errors`, errors.length === 0, errors.slice(0, 2).join('; '));
  await page.close();
}
await browser.close();
if (aboutMissing) console.log('NOTE: this checkout has no About screen, so those cases were skipped.');
console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} ${reportOnly ? 'finding(s)' : 'check(s) failed'}`}`);
process.exit(reportOnly || failures === 0 ? 0 : 1);
