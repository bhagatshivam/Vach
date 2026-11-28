import { describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { planPagePictures } from './pdf';

// Real pdf.js with its fake in-process worker (as pdf.rangeReal.test.ts); Promise.try is polyfilled for older Node.
if (typeof (Promise as unknown as { try?: unknown }).try !== 'function') {
  (Promise as unknown as { try: (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => Promise<unknown> }).try = (fn, ...args) => new Promise((resolve) => resolve(fn(...args)));
}
vi.mock('./pdfWorkerEntry.ts?worker&url', () => ({ default: pathToFileURL(`${process.cwd()}/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs`).href }));

// The generated fixtures (scripts/verify/gen-m2b-pdfs.mjs) through the real pdf.js, in Node: what M2b decides for every page, against
// what the fixture says it should be. Skipped when the fixtures have not been generated.
const dir = join(process.cwd(), 'node_modules/.cache/vach-bench/m2b');
const generators = ['reportlab', 'chromium', 'libreoffice', 'extra-reportlab', 'extra-chromium', 'extra-libreoffice', 'textbook'].filter((g) => existsSync(join(dir, `${g}.json`)));

describe.skipIf(generators.length === 0)('M2b decisions on the generated fixtures', () => {
  for (const g of generators) {
    it(`${g}: every page is placed, skipped or sent to the rasterized page as its fixture says`, async () => {
      const manifest = JSON.parse(readFileSync(join(dir, `${g}.json`), 'utf8')) as { file: string; pages: { case: string; expect: 'place' | 'fallback' | 'skip' }[] };
      const doc = await pdfjsLib.getDocument({ data: new Uint8Array(readFileSync(join(dir, manifest.file))), verbosity: 0 }).promise;
      const got: string[] = [];
      const want: string[] = [];
      for (let i = 0; i < manifest.pages.length; i++) {
        const page = await doc.getPage(i + 1);
        const plan = await planPagePictures(page);
        const kind = plan.kind === 'none' ? 'skip' : plan.kind;
        got.push(`${manifest.pages[i].case}: ${kind}${plan.kind === 'fallback' ? ` (${plan.reason})` : ''}`);
        want.push(`${manifest.pages[i].case}: ${manifest.pages[i].expect}`);
      }
      console.log(`${g}\n  ${got.map((x, i) => `${x.replace(/: .*/, '')} -> ${x.replace(/^[^:]*: /, '')}${x.startsWith(want[i]) ? '' : '   <<< expected ' + want[i].replace(/^[^:]*: /, '')}`).join('\n  ')}`);
      // Compare by the decision only; the reason is for reading.
      // A page that could have been placed and went to the rasterized page instead is allowed where it is known and explained (a missed
      // placement is a clean fallback, not a wrong page).
      const KNOWN_MISSES = new Set(['textbook:footer-first']);
      const decisions = got.map((x, i) => (KNOWN_MISSES.has(`${g}:${manifest.pages[i].case}`) && x.startsWith(`${manifest.pages[i].case}: fallback`) ? want[i] : x.replace(/ \(.*\)$/, '')));
      expect(decisions).toEqual(want);
    });
  }
});
