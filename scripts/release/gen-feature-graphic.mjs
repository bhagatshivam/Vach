#!/usr/bin/env node
// Renders the Google Play feature graphic (docs/play/assets/feature-graphic.png): 1024 x 500, 24-bit RGB PNG with no alpha
// channel (Play rejects transparency). The design is the one in docs/play/store-listing.md: the icon's deep violet, the white
// open-book mark on the left, "Vach" and a one-line promise on the right, all text inside the central 924 x 400 safe area.
//
//   node scripts/release/gen-feature-graphic.mjs
//
// Needs Playwright with a Chromium and Python 3 with Pillow (used only to drop the alpha channel).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const require = createRequire(join(repo, 'package.json'));
const { chromium } = require('playwright');

const BOOK = 'M52,38 C45,34 36,33 29,35 L29,71 C36,69 45,70 52,74 Z M56,38 C63,34 72,33 79,35 L79,71 C72,69 63,70 56,74 Z';
const font = pathToFileURL(join(repo, 'node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2')).href;
const fontRegular = pathToFileURL(join(repo, 'node_modules/@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2')).href;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Atk'; font-weight: 700; src: url('${font}') format('woff2'); }
@font-face { font-family: 'Atk'; font-weight: 400; src: url('${fontRegular}') format('woff2'); }
html, body { margin: 0; width: 1024px; height: 500px; overflow: hidden; }
body { position: relative; background: radial-gradient(ellipse at 22% 50%, #5B21B6 0%, #4C1D95 55%, #3B1577 100%); font-family: 'Atk', system-ui, sans-serif; color: #fff; }
.faint { position: absolute; right: 36px; top: 40px; font: 400 300px/1 'FreeSerif', 'Noto Serif Devanagari', serif; color: #fff; opacity: 0.06; }
.book { position: absolute; left: 100px; top: 100px; width: 300px; height: 300px; }
.text { position: absolute; left: 470px; top: 150px; width: 460px; }
h1 { margin: 0; font-size: 132px; line-height: 1; font-weight: 700; letter-spacing: -2px; }
.tag { margin: 22px 0 0; font-size: 38px; font-weight: 700; line-height: 1.15; }
.fmt { margin: 16px 0 0; font-size: 26px; font-weight: 400; letter-spacing: 3px; opacity: 0.85; }
</style></head><body>
<div class="faint">वाच</div>
<svg class="book" viewBox="22 28 64 54" xmlns="http://www.w3.org/2000/svg"><path d="${BOOK}" fill="#fff"/></svg>
<div class="text"><h1>Vach</h1><p class="tag">Your books. Offline.</p><p class="fmt">EPUB · PDF · WORD</p></div>
</body></html>`;

const dir = mkdtempSync(join(tmpdir(), 'vach-fg-'));
const htmlPath = join(dir, 'fg.html');
const rawPath = join(dir, 'raw.png');
writeFileSync(htmlPath, html);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(htmlPath).href);
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.screenshot({ path: rawPath, clip: { x: 0, y: 0, width: 1024, height: 500 } });
await browser.close();

const out = join(repo, 'docs/play/assets/feature-graphic.png');
execFileSync('python3', ['-I', '-c', 'import sys; from PIL import Image; im = Image.open(sys.argv[1]).convert("RGB"); assert im.size == (1024, 500); im.save(sys.argv[2], "PNG")', rawPath, out]);
rmSync(dir, { recursive: true, force: true });
console.log('wrote docs/play/assets/feature-graphic.png');
