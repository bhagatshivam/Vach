import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ImageStore, type ImageDeps } from './imageProcessor';
import { flattenToLeafBlocks } from './readerAnchor';
import { htmlToSearchText } from './search';
import { pageKindOfHtml } from './pdfBook';

vi.mock('./pdfWorkerEntry.ts?worker&url', () => ({ default: 'worker.js' }));
// Canvas encoding needs a browser; in jsdom a picture "encodes" to the bytes of a 2x1 PNG header (enough for the store to read a size).
const PNG = (() => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  b.set([0, 0, 4, 176, 0, 0, 3, 32], 16); // 1200 x 800
  return b;
})();
const encode = vi.hoisted(() => ({ result: null as unknown }));
vi.mock('./pdfImageBytes', () => ({
  MAX_ENCODED_SIDE: 4096,
  getImageObject: vi.fn(async () => ({ width: 1200, height: 800 })),
  encodeImageObject: vi.fn(async () => encode.result),
}));

import { classifyAndRenderPage, buildMixedPagePlaceholder, setPdfFallbackPolicy, setPdfImagePlacement, type PageImageContext } from './pdf';

type Item = { str: string; transform: number[]; height: number; width: number; hasEOL?: boolean };
// A 595 x 842 page: three paragraphs of two lines each at tops 760 / 420 / 250 (y is the baseline), a 300 x 180 figure between the first two.
const TEXT: Item[] = [
  { str: 'First paragraph line one', transform: [1, 0, 0, 1, 70, 746], height: 12, width: 400 },
  { str: 'first paragraph line two', transform: [1, 0, 0, 1, 70, 732], height: 12, width: 400 },
  { str: 'Second paragraph line one', transform: [1, 0, 0, 1, 70, 410], height: 12, width: 400 },
  { str: 'second paragraph line two', transform: [1, 0, 0, 1, 70, 396], height: 12, width: 400 },
  { str: 'Third paragraph line one', transform: [1, 0, 0, 1, 70, 240], height: 12, width: 400 },
  { str: 'third paragraph line two', transform: [1, 0, 0, 1, 70, 226], height: 12, width: 400 },
];
const PAINT_FIGURE = [[OPS.save], [OPS.transform, [300, 0, 0, 180, 150, 500]], [OPS.paintImageXObject, ['img_p0_1', 1200, 800]], [OPS.restore]] as const;

function fakePage(opList: readonly (readonly [number, unknown?])[], items: Item[] = TEXT, extra: Partial<{ rotate: number }> = {}): PDFPageProxy {
  return {
    getTextContent: async () => ({ items }),
    getOperatorList: async () => ({ fnArray: opList.map((o) => o[0]), argsArray: opList.map((o) => o[1] ?? null) }),
    getViewport: () => ({ width: 595, height: 842 }),
    view: [0, 0, 595, 842],
    rotate: extra.rotate ?? 0,
    cleanup: () => {},
  } as unknown as PDFPageProxy;
}

const deps: ImageDeps = {
  viewport: () => ({ width: 360, devicePixelRatio: 2 }),
  createObjectURL: (() => {
    let n = 0;
    return () => `blob:http://x/${++n}`;
  })(),
  revokeObjectURL: () => {},
  resample: async () => new Blob(['x']),
} as unknown as ImageDeps;

let store: ImageStore;
let context: PageImageContext;
beforeEach(() => {
  encode.result = { bytes: PNG, mime: 'image/png', width: 1200, height: 800 };
  store = new ImageStore(deps, { dropGraceMs: 0 });
  context = { store, reread: async () => PNG };
  setPdfImagePlacement(true);
  setPdfFallbackPolicy('raster');
});

const dom = (html: string) => {
  const el = document.createElement('section');
  el.innerHTML = html;
  return el;
};

describe('M2b on a text page (pdf.ts classifyAndRenderPage)', () => {
  it('puts the figure between the paragraphs it sits between, as a figure the book\'s own image store knows', async () => {
    const page = await classifyAndRenderPage(fakePage(PAINT_FIGURE), 3, context);
    expect(page.m2b).toEqual({ outcome: 'placed', figures: 1 });
    expect(page.pageKind).toBe('text');
    const section = dom(page.html);
    expect(Array.from(section.children).map((c) => c.tagName.toLowerCase())).toEqual(['p', 'figure', 'p', 'p']);
    const img = section.querySelector('figure img')!;
    expect(img.getAttribute('width')).toBe('1200');
    expect(img.getAttribute('height')).toBe('800');
    expect(img.getAttribute('style')).toContain('aspect-ratio:1200 / 800'); // the height is reserved before the picture loads
    expect(store.describe(img.getAttribute('src')!)).toMatchObject({ width: 1200, height: 800 });
    expect(section.querySelector('figure')!.getAttribute('style')).toMatch(/width:\d+(\.\d)?%/);
  });

  it('leaves a page with no picture, a tiny picture, and a background exactly as it always was', async () => {
    const baseline = await classifyAndRenderPage(fakePage([]), 3, context);
    expect(baseline.m2b).toBeUndefined();
    const icon = await classifyAndRenderPage(fakePage([[OPS.transform, [12, 0, 0, 12, 100, 500]], [OPS.paintImageXObject, ['i', 10, 10]]]), 3, context);
    const background = await classifyAndRenderPage(fakePage([[OPS.transform, [595, 0, 0, 842, 0, 0]], [OPS.paintImageXObject, ['b', 10, 10]]]), 3, context);
    expect(icon.html).toBe(baseline.html);
    expect(background.html).toBe(baseline.html);
    expect(store.liveUrlCount).toBe(0);
  });

  it('shows the same page with M2b switched off, or without an image store', async () => {
    const baseline = await classifyAndRenderPage(fakePage([]), 3, context);
    setPdfImagePlacement(false);
    expect((await classifyAndRenderPage(fakePage(PAINT_FIGURE), 3, context)).html).toBe(baseline.html);
    setPdfImagePlacement(true);
    expect((await classifyAndRenderPage(fakePage(PAINT_FIGURE), 3, null)).html).toBe(baseline.html);
  });

  it('adds and removes no text: the search text of a page is the same with the figure placed', async () => {
    const withFigure = await classifyAndRenderPage(fakePage(PAINT_FIGURE), 3, context);
    const without = await classifyAndRenderPage(fakePage([]), 3, null);
    expect(htmlToSearchText(withFigure.html)).toBe(htmlToSearchText(without.html));
  });

  it('does not change the blocks saved reading positions are counted in', async () => {
    const withFigure = dom((await classifyAndRenderPage(fakePage(PAINT_FIGURE), 3, context)).html);
    const without = dom((await classifyAndRenderPage(fakePage([]), 3, null)).html);
    expect(flattenToLeafBlocks(withFigure).map((b) => b.textContent)).toEqual(flattenToLeafBlocks(without).map((b) => b.textContent));
  });

  it('sends an ambiguous page to the rasterized renderer, and does not count it as a scanned page', async () => {
    const beside = [...TEXT, { str: 'text beside the picture', transform: [1, 0, 0, 1, 470, 560], height: 12, width: 100 }];
    const page = await classifyAndRenderPage(fakePage(PAINT_FIGURE, beside), 3, context);
    expect(page.m2b).toEqual({ outcome: 'fallback', reason: 'text-beside-image' });
    expect(page.html).toBe(buildMixedPagePlaceholder(3, 595, 842));
    expect(page.html).toContain('id="pdf-page-3"'); // the lazy page loader finds and rasterizes it as it does a scan
    expect(page.html).toContain('pdf-page-mixed');
    expect(pageKindOfHtml(page.html)).not.toBe('raster'); // the scanned-book notice is not fed by it
    expect(page.pageKind).toBe('text');
    expect(store.liveUrlCount).toBe(0); // nothing was decoded for a page that falls back
  });

  it('can fall back to the text it has always had instead (the policy switch)', async () => {
    setPdfFallbackPolicy('text');
    const rotated = [[OPS.transform, [0, 180, -300, 0, 450, 500]], [OPS.paintImageXObject, ['i', 10, 10]]] as const;
    const page = await classifyAndRenderPage(fakePage(rotated), 3, context);
    const baseline = await classifyAndRenderPage(fakePage([]), 3, null);
    expect(page.m2b?.outcome).toBe('fallback');
    expect(page.html).toBe(baseline.html);
  });

  it('falls back rather than leave a picture out when it cannot be turned into an image', async () => {
    encode.result = null;
    const page = await classifyAndRenderPage(fakePage(PAINT_FIGURE), 3, context);
    expect(page.m2b).toEqual({ outcome: 'fallback', reason: 'image-unavailable' });
    expect(page.html).toContain('pdf-page-mixed');
  });

  it('keeps a text page with a rasterized fallback out of the scanned-page notice, and a scan with no text as it was', async () => {
    const scan = await classifyAndRenderPage(fakePage([[OPS.transform, [595, 0, 0, 842, 0, 0]], [OPS.paintImageXObject, ['b', 10, 10]]], []), 1, context);
    expect(scan.pageKind).toBe('raster');
    expect(pageKindOfHtml(scan.html)).toBe('raster');
  });
});
