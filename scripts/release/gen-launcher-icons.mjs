#!/usr/bin/env node
// Renders the legacy (Android 7.x, API 24-25) launcher icons: ic_launcher.png (rounded square) and
// ic_launcher_round.png (circle) in every density, from the same book shape the adaptive icon uses
// (android/app/src/main/res/drawable/ic_launcher_foreground.xml). Android 8+ ignores these PNGs and
// uses the adaptive XML. Also writes the 512x512 Play Store icon to docs/play/assets/icon-512.png.
//
//   node scripts/release/gen-launcher-icons.mjs
//
// Needs Playwright with a Chromium (pre-installed in the Claude Code sandbox).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const require = createRequire(join(repo, 'package.json'));
const { chromium } = require('playwright');

const BOOK = 'M52,38 C45,34 36,33 29,35 L29,71 C36,69 45,70 52,74 Z M56,38 C63,34 72,33 79,35 L79,71 C72,69 63,70 56,74 Z';
const BG = '#4C1D95';
const DENSITIES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

// 108-unit adaptive canvas; the visible 72-unit window is cropped to for the legacy shapes.
const svg = (shape) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="100%" height="100%">
  <defs><clipPath id="c">${shape === 'round' ? '<circle cx="54" cy="54" r="36"/>' : '<rect x="18" y="18" width="72" height="72" rx="14"/>'}</clipPath></defs>
  <g clip-path="url(#c)"><rect x="0" y="0" width="108" height="108" fill="${BG}"/><path d="${BOOK}" fill="#fff"/></g></svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(shape, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0;background:transparent">${svg(shape)}</body>`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
const res = join(repo, 'android/app/src/main/res');
for (const [density, size] of Object.entries(DENSITIES)) {
  const dir = join(res, `mipmap-${density}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ic_launcher.png'), await render('square', size));
  writeFileSync(join(dir, 'ic_launcher_round.png'), await render('round', size));
}
// Play Store icon: a full-bleed square (Play applies its own mask), 512 px.
mkdirSync(join(repo, 'docs/play/assets'), { recursive: true });
await page.setViewportSize({ width: 512, height: 512 });
await page.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="512" height="512"><rect x="0" y="0" width="108" height="108" fill="${BG}"/><path d="${BOOK}" fill="#fff"/></svg></body>`);
writeFileSync(join(repo, 'docs/play/assets/icon-512.png'), await page.screenshot({ clip: { x: 0, y: 0, width: 512, height: 512 } }));
await browser.close();
console.log('wrote legacy launcher icons and docs/play/assets/icon-512.png');
