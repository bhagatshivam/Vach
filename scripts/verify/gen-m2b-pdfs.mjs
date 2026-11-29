#!/usr/bin/env node
// Fixtures for the PDF M2b spike (embedded pictures on text pages): PDFs from three different generators - reportlab, Chromium
// print-to-PDF and LibreOffice - one case per page, plus a manifest (<name>.json) with what each page is, what the reader should
// make of it ('place' the pictures in the reflowed text, 'fallback' to the rasterized page, 'skip' = no qualifying picture, page
// unchanged) and the reading order of its text markers and figures. Deterministic enough; never committed except as a few KB of script.
//
//   node scripts/verify/gen-m2b-pdfs.mjs [outDir]       (default node_modules/.cache/vach-bench/m2b)

import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const require = createRequire(join(repo, 'package.json'));
const out = resolve(process.argv[2] ?? join(repo, 'node_modules/.cache/vach-bench/m2b'));
mkdirSync(out, { recursive: true });

execFileSync('python3', [join(here, 'm2b/gen_images.py'), out], { stdio: 'inherit' });
execFileSync('python3', [join(here, 'm2b/gen_reportlab.py'), out], { stdio: 'inherit' });
execFileSync('python3', [join(here, 'm2b/gen_reportlab_extra.py'), out], { stdio: 'inherit' });
execFileSync('python3', [join(here, 'm2b/gen_reportlab_long.py'), out], { stdio: 'inherit' });
execFileSync('python3', [join(here, 'm2b/gen_reportlab_textbook.py'), out], { stdio: 'inherit' });
execFileSync('python3', [join(here, 'm2b/gen_reportlab_logo.py'), out], { stdio: 'inherit' });

const LOREM = 'The caravan reached the ridge at dusk, and from there the whole valley lay open beneath them: the river, the long road, the lamps of the town coming on one by one. ';
const P = (tag, n = 3) => `<p>${tag}: ${LOREM.repeat(n)}</p>`;
const fig = (name, w, extra = '') => `<img src="img/${name}.png" style="width:${w}px;display:block;margin:10px auto;${extra}">`;
const url = (name) => `img/${name}.png`;

// ---- Chromium print-to-PDF ---------------------------------------------------------------------------------------------------------------
const chromiumCases = [
  ['fig-between', 'place', `${P('CA1')}${P('CA2')}${fig('fig1', 300)}${P('CA3')}${P('CA4', 2)}`, ['CA1', 'CA2', 'FIG:fig1', 'CA3', 'CA4'], ['fig1']],
  ['fig-caption', 'place', `${P('CB1')}<figure style="margin:10px auto;width:320px;text-align:center">${fig('fig2', 320, 'margin:0')}<figcaption>CBcap: Figure 2. A picture and its caption.</figcaption></figure>${P('CB2')}${P('CB3', 2)}`, ['CB1', 'FIG:fig2', 'CBcap', 'CB2', 'CB3'], ['fig2']],
  ['icon-inline', 'skip', `<p>CC1: ${LOREM} Tap <img src="img/icon.png" style="width:12px;height:12px;vertical-align:middle"> to continue. ${LOREM}</p>${P('CC2')}`, ['CC1', 'CC2'], []],
  ['background', 'skip', `<div style="position:absolute;inset:0;z-index:-1;background:url(${url('bg')}) center/cover"></div>${P('CD1')}${P('CD2', 2)}`, ['CD1', 'CD2'], []],
  ['two-column-fig', 'fallback', `<div style="column-count:2;column-gap:30px">${P('CE1', 4)}<img src="img/fig5.png" style="width:100%;display:block;margin:8px 0">${P('CE2', 4)}${P('CE3', 4)}</div>`, ['CE1', 'CE2', 'CE3'], ['fig5']],
  ['rotated', 'fallback', `${P('CF1')}<img src="img/fig6.png" style="width:240px;display:block;margin:70px auto;transform:rotate(90deg)">${P('CF2')}`, ['CF1', 'CF2'], ['fig6']],
  ['clipped', 'fallback', `${P('CG1')}<img src="img/fig7.png" style="width:260px;height:260px;object-fit:cover;border-radius:50%;display:block;margin:10px auto">${P('CG2')}`, ['CG1', 'CG2'], ['fig7']],
  ['many-small', 'fallback', `${P('CJ1', 2)}<div style="width:280px;margin:0 auto">${Array.from({ length: 30 }, (_, i) => `<img src="img/tile${i % 6}.png" style="width:44px;height:44px;margin:2px">`).join('')}</div>${P('CJ2', 2)}`, ['CJ1', 'CJ2'], []],
  ['float-wrap', 'fallback', `${P('CK1', 1)}<img src="img/fig2.png" style="float:left;width:180px;margin:4px 14px 6px 0">${P('CK2', 6)}${P('CK3', 2)}`, ['CK1', 'CK2', 'CK3'], ['fig2']],
  ['side-by-side', 'fallback', `${P('CL1')}<div style="display:flex;gap:12px;justify-content:center"><img src="img/fig1.png" style="width:240px"><img src="img/fig11b.png" style="width:240px"></div>${P('CL2')}`, ['CL1', 'CL2'], ['fig1', 'fig11b']],
  ['textbook', 'place', `<div style="font:9px sans-serif;color:#555;border-bottom:1px solid #999;padding-bottom:4px;margin-bottom:14px">CHAPTER 3 &middot; Rivers and their valleys</div><h2 style="font-size:22px;margin:0 0 8px">CM0 3.2 How a river shapes a valley</h2>${P('CM1', 2)}<h3 style="margin:10px 0 4px">CM2 Erosion</h3>${P('CM3', 2)}<figure style="margin:10px 0;text-align:center">${fig('fig11b', 380, 'margin:0 auto')}<figcaption style="font-size:11px">CMcap: Figure 3.2 The upper course of a river.</figcaption></figure>${P('CM4', 2)}<ul><li>CM5 first point</li><li>CM6 second point</li></ul><div style="position:absolute;bottom:30px;left:0;right:0;text-align:center;font:10px sans-serif">47</div>`, ['CM0', 'CM1', 'CM2', 'CM3', 'FIG:fig11b', 'CMcap', 'CM4', 'CM5', 'CM6'], ['fig11b']],
];
const chromiumHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
 body{margin:0;font:11pt/1.4 'Times New Roman',serif} section{box-sizing:border-box;width:210mm;height:296mm;padding:20mm;page-break-after:always;position:relative;overflow:hidden}
 p{margin:0 0 8px} @page{size:A4;margin:0}</style></head><body>${chromiumCases.map(([, , html]) => `<section>${html}</section>`).join('')}</body></html>`;
writeFileSync(join(out, 'chromium.html'), chromiumHtml);
const { chromium } = require('playwright');
const browser = await chromium.launch();
{
  const page = await browser.newPage();
  await page.goto(pathToFileURL(join(out, 'chromium.html')).href);
  await page.waitForTimeout(300);
  await page.pdf({ path: join(out, 'chromium.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  await page.close();
}
writeFileSync(join(out, 'chromium.json'), JSON.stringify({ file: 'chromium.pdf', generator: 'chromium', pages: chromiumCases.map(([c, expect, , order, figs]) => ({ case: c, expect, order, figs })) }, null, 1));

// ---- LibreOffice (HTML opened by Writer/Web, exported to PDF) -----------------------------------------------------------------------------
const lo = (tag, n = 3) => `<p style="margin-bottom:0.2cm">${tag}: ${LOREM.repeat(n)}</p>`;
const loImg = (name, w, h, extra = '') => `<p style="text-align:center"><img src="img/${name}.png" width="${w}" height="${h}" ${extra}></p>`;
const brk = '<p style="page-break-before:always"></p>';
const loCases = [
  ['fig-between', 'place', `${lo('LA1')}${lo('LA2')}${loImg('fig1', 300, 200)}${lo('LA3')}${lo('LA4', 2)}`, ['LA1', 'LA2', 'FIG:fig1', 'LA3', 'LA4'], ['fig1']],
  ['fig-caption', 'place', `${lo('LB1')}${loImg('fig2', 320, 213)}<p style="text-align:center"><i>LBcap: Figure 2. A picture and its caption.</i></p>${lo('LB2')}${lo('LB3', 2)}`, ['LB1', 'FIG:fig2', 'LBcap', 'LB2', 'LB3'], ['fig2']],
  ['icon-inline', 'skip', `<p>LC1: ${LOREM} Tap <img src="img/icon.png" width="12" height="12"> to continue. ${LOREM}</p>${lo('LC2')}`, ['LC1', 'LC2'], []],
  ['float-wrap', 'fallback', `${lo('LD1', 1)}<p><img src="img/fig5.png" width="180" height="120" align="left" hspace="10">LD2: ${LOREM.repeat(8)}</p>${lo('LD3', 2)}`, ['LD1', 'LD2', 'LD3'], ['fig5']],
  ['textbook', 'place', `<h2>LE0 4.1 The water cycle</h2>${lo('LE1', 2)}${loImg('fig11a', 360, 240)}<p style="text-align:center"><i>LEcap: Figure 4.1 Evaporation and rain.</i></p>${lo('LE2', 2)}<ul><li>LE3 evaporation</li><li>LE4 condensation</li></ul>`, ['LE0', 'LE1', 'FIG:fig11a', 'LEcap', 'LE2', 'LE3', 'LE4'], ['fig11a']],
];
const loHtml = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:'Times New Roman';font-size:11pt}</style></head><body>${loCases.map(([, , html], i) => (i ? brk : '') + html).join('')}</body></html>`;
writeFileSync(join(out, 'libreoffice.html'), loHtml);
try {
  rmSync(join(out, 'libreoffice.pdf'), { force: true });
  execFileSync('soffice', ['--headless', '--convert-to', 'pdf:writer_web_pdf_Export', '--outdir', out, join(out, 'libreoffice.html')], { stdio: 'ignore', timeout: 120000 });
  writeFileSync(join(out, 'libreoffice.json'), JSON.stringify({ file: 'libreoffice.pdf', generator: 'libreoffice', pages: loCases.map(([c, expect, , order, figs]) => ({ case: c, expect, order, figs })) }, null, 1));
} catch (e) {
  console.log('LibreOffice conversion failed:', String(e).slice(0, 200));
}

// ---- the harder Chromium pages ------------------------------------------------------------------------------------------------------------
const chromiumExtra = [
  ['img-first', 'place', `${fig('fig8', 300)}${P('EA1')}${P('EA2', 2)}`, ['FIG:fig8', 'EA1', 'EA2'], ['fig8']],
  ['img-last', 'place', `${P('EB1')}${P('EB2')}<figure style="margin:10px auto;width:320px;text-align:center">${fig('fig1', 320, 'margin:0')}<figcaption>EBcap: Figure 9. Last on the page.</figcaption></figure>`, ['EB1', 'EB2', 'FIG:fig1', 'EBcap'], ['fig1']],
  ['alpha-logo', 'place', `${P('EC1')}<img src="img/alpha.png" style="width:200px;display:block;margin:10px auto">${P('EC2')}`, ['EC1', 'FIG:alpha', 'EC2'], ['alpha']],
  ['photo-big', 'place', `${P('ED1')}<img src="img/photo.jpg" style="width:380px;display:block;margin:10px auto">${P('ED2')}`, ['ED1', 'FIG:photo', 'ED2'], ['photo']],
  ['full-width-in-columns', 'fallback', `<div style="column-count:2;column-gap:30px">${P('EE1', 5)}<img src="img/fig5.png" style="column-span:all;width:100%;display:block;margin:8px 0">${P('EE2', 5)}</div>`, ['EE1', 'EE2'], ['fig5']],
  ['label-over-image', 'fallback', `${P('EF1')}<div style="position:relative;width:320px;margin:0 auto"><img src="img/fig11b.png" style="width:320px;display:block"><span style="position:absolute;left:20px;top:80px;color:#fff;font:bold 16px sans-serif">EFlabel over the picture</span></div>${P('EF2')}`, ['EF1', 'EF2'], ['fig11b']],
  ['table-with-image', 'fallback', `${P('EG1', 1)}<table style="width:100%;border-collapse:collapse"><tr><td style="width:170px;vertical-align:top"><img src="img/fig2.png" style="width:160px"></td><td>${P('EG2', 3)}</td></tr></table>${P('EG3', 1)}`, ['EG1', 'EG2', 'EG3'], ['fig2']],
  ['header-logo', 'fallback', `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span style="font:12px sans-serif">EH0 Annual report</span><img src="img/fig7.png" style="width:90px;height:45px;object-fit:fill"></div>${P('EH1')}${P('EH2')}`, ['EH0', 'EH1', 'EH2'], ['fig7']],
  ['tall-figure', 'place', `${P('EI1', 2)}<img src="img/fig6.png" style="width:300px;height:560px;object-fit:fill;display:block;margin:10px auto">${P('EI2', 2)}`, ['EI1', 'FIG:fig6', 'EI2'], ['fig6']],
  ['caption-beside', 'fallback', `${P('EJ1', 1)}<div style="display:flex;gap:16px;align-items:center"><img src="img/fig9.png" style="width:220px"><span>EJcap: Figure 5. The caption is beside the picture, as in a narrow textbook margin.</span></div>${P('EJ2', 2)}`, ['EJ1', 'EJcap', 'EJ2'], ['fig1']],
  ['footnotes', 'place', `${P('EK1')}${fig('fig12', 300)}${P('EK2', 2)}<div style="position:absolute;left:20mm;right:20mm;bottom:25mm;border-top:1px solid #000;padding-top:4px;font-size:9px">EK3 1 A footnote at the foot of the page.<br>EK4 2 Another footnote.</div>`, ['EK1', 'FIG:fig12', 'EK2', 'EK3', 'EK4'], ['fig12']],
  ['sidebar-box', 'place', `<h2 style="margin:0 0 8px">EL0 Chapter 5</h2>${P('EL1', 2)}<div style="background:#e6eef8;border:1px solid #89a;padding:8px;margin:8px 0"><b>ELbox Key idea:</b> a shaded box with words in it.</div>${fig('fig11a', 340)}<p>ELcap: Figure 5.1 Something drawn.</p>${P('EL2', 2)}<ol><li>EL3 one</li><li>EL4 two</li></ol>`, ['EL0', 'EL1', 'ELbox', 'FIG:fig11a', 'ELcap', 'EL2', 'EL3', 'EL4'], ['fig11a']],
  ['stacked-captions', 'place', `${P('EM1', 2)}<figure style="margin:8px auto;width:300px;text-align:center">${fig('fig10', 300, 'margin:0')}<figcaption>EMa Figure A.</figcaption></figure><figure style="margin:8px auto;width:300px;text-align:center">${fig('fig13', 300, 'margin:0')}<figcaption>EMb Figure B.</figcaption></figure>${P('EM2', 2)}`, ['EM1', 'FIG:fig10', 'EMa', 'FIG:fig13', 'EMb', 'EM2'], ['fig10', 'fig13']],
];
const extraHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
 body{margin:0;font:11pt/1.4 'Times New Roman',serif} section{box-sizing:border-box;width:210mm;height:296mm;padding:20mm;page-break-after:always;position:relative;overflow:hidden}
 p{margin:0 0 8px} @page{size:A4;margin:0}</style></head><body>${chromiumExtra.map(([, , html]) => `<section>${html}</section>`).join('')}</body></html>`;
writeFileSync(join(out, 'extra-chromium.html'), extraHtml);
{
  const page = await browser.newPage();
  await page.goto(pathToFileURL(join(out, 'extra-chromium.html')).href);
  await page.waitForTimeout(500);
  await page.pdf({ path: join(out, 'extra-chromium.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  await page.close();
}
writeFileSync(join(out, 'extra-chromium.json'), JSON.stringify({ file: 'extra-chromium.pdf', generator: 'chromium-extra', pages: chromiumExtra.map(([c, expect, , order, figs]) => ({ case: c, expect, order, figs })) }, null, 1));

// ---- the harder LibreOffice pages ------------------------------------------------------------------------------------------------------------
const loExtra = [
  ['wrap-right', 'fallback', `${lo('FA1', 1)}<p><img src="img/fig1.png" width="200" height="133" align="right" hspace="12">FA2: ${LOREM.repeat(8)}</p>${lo('FA3', 2)}`, ['FA1', 'FA2', 'FA3'], ['fig1']],
  ['two-stacked', 'place', `${lo('FB1', 2)}${loImg('fig2', 300, 200)}${lo('FB2', 1)}${loImg('fig3', 300, 200)}${lo('FB3', 2)}`, ['FB1', 'FIG:fig2', 'FB2', 'FIG:fig3', 'FB3'], ['fig2', 'fig3']],
  ['table-image', 'fallback', `${lo('FC1', 1)}<table border="1" cellpadding="6"><tr><td width="200"><img src="img/fig5.png" width="180" height="120"></td><td>FC2: ${LOREM.repeat(3)}</td></tr></table>${lo('FC3', 2)}`, ['FC1', 'FC2', 'FC3'], ['fig5']],
  ['heading-figure', 'place', `<h2>FD0 6.1 A heading</h2>${loImg('fig11b', 340, 226)}${lo('FD1', 3)}`, ['FD0', 'FIG:fig11b', 'FD1'], ['fig11b']],
  ['inline-medium', 'fallback', `<p>FE1: ${LOREM} An inline picture <img src="img/fig8.png" width="70" height="46" align="absmiddle"> in the middle of a line. ${LOREM}</p>${lo('FE2', 2)}`, ['FE1', 'FE2'], ['fig8']],
];
const loExtraHtml = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:'Times New Roman';font-size:11pt}</style></head><body>${loExtra.map(([, , html], i) => (i ? brk : '') + html).join('')}</body></html>`;
writeFileSync(join(out, 'extra-libreoffice.html'), loExtraHtml);
try {
  rmSync(join(out, 'extra-libreoffice.pdf'), { force: true });
  execFileSync('soffice', ['--headless', '--convert-to', 'pdf:writer_web_pdf_Export', '--outdir', out, join(out, 'extra-libreoffice.html')], { stdio: 'ignore', timeout: 120000 });
  writeFileSync(join(out, 'extra-libreoffice.json'), JSON.stringify({ file: 'extra-libreoffice.pdf', generator: 'libreoffice-extra', pages: loExtra.map(([c, expect, , order, figs]) => ({ case: c, expect, order, figs })) }, null, 1));
} catch (e) {
  console.log('LibreOffice (extra) conversion failed:', String(e).slice(0, 200));
}
await browser.close();
console.log('fixtures in', out, existsSync(join(out, 'libreoffice.pdf')) ? '(3 generators)' : '(LibreOffice missing)');
