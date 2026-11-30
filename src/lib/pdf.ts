// The "legacy" build, not the main 'pdfjs-dist' entry - it bundles its own
// core-js-based self-polyfills for the very new built-ins pdf.js v6 uses
// internally (Map.prototype.getOrInsertComputed, Math.sumPrecise - see
// pdfCompatPolyfills.ts for the full story and why this app also keeps its
// own redundant polyfills on top). The main build has none of that
// compatibility-shim infrastructure at all. API and worker MUST come from
// the same build - pdf.js throws a version-mismatch error between a
// legacy API and a non-legacy worker (or vice versa), so both imports
// below point at the legacy tree.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
// `?worker&url` bundles this project's own tiny wrapper (pdfWorkerEntry.ts)
// as a proper worker chunk and gives back its URL - not pdfjs-dist's own
// worker file directly, since the wrapper installs this app's own
// (redundant, defensive) polyfills inside the worker's own realm before
// pdf.worker.mjs's module body runs. Fully local - verified against a real
// production build that this pulls in zero CDN/network references.
import pdfWorkerUrl from './pdfWorkerEntry.ts?worker&url';
import { sanitizePlainTextOnly } from './epub';
import { detectPdfCompatGaps, installPdfCompatPolyfills } from './pdfCompatPolyfills';
import type { FileSource } from './fileBridge';
import type { TocItem } from './toc';
import { BridgeRangeTransport, PDF_INITIAL_BYTES, PDF_RANGE_CHUNK_BYTES } from './pdfRangeTransport';
import { PdfPageExtractor } from './pdfPages';
import { describeOpenError } from './openError';
import type { ImageStore, RegisteredImage } from './imageProcessor';
import { RepeatedImageTracker, isCandidateFigure, planPageImages, scanPageImages, type BlockExtent, type PaintedImage, type PagePlan, type PlacedFigure, type TextBox } from './pdfImages';
import { MAX_ENCODED_SIDE, encodeImageObject, getImageObject, imageFingerprint } from './pdfImageBytes';

// Logged once, main thread only - the worker's own copy of this check logs
// from pdfWorkerEntry.ts, since it's a separate realm with its own
// available/missing built-ins. Console only, never surfaced in the UI;
// exists purely so a report of a real device actually hitting either gap
// (despite the legacy build + both polyfills) is diagnosable via
// chrome://inspect without needing the device in hand.
{
  const gaps = detectPdfCompatGaps();
  if (gaps.getOrInsertComputedMissing || gaps.sumPreciseMissing) {
    console.log(
      '[pdf] main-thread compat check - natively missing:',
      [gaps.getOrInsertComputedMissing && 'Map.prototype.getOrInsertComputed', gaps.sumPreciseMissing && 'Math.sumPrecise']
        .filter(Boolean)
        .join(', '),
      '| userAgent:',
      navigator.userAgent,
    );
  }
}

// Same polyfills, installed on the MAIN thread too: PDFPageProxy's own
// request-deduplication caches (e.g. the one getOperatorList/render check
// before ever messaging the worker) live here, in a separate JS realm from
// the worker - each needs its own copy.
installPdfCompatPolyfills();

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PageKind = 'text' | 'raster' | 'blank';

export type ParseEvent =
  | { type: 'title'; title: string }
  | { type: 'total'; count: number }
  | { type: 'chapter'; html: string; pageKind?: PageKind };

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  height: number;
  hasEOL: boolean;
  /** Extent along the line, in user-space units (for M2b's geometry; reconstructPage does not use it). */
  width: number;
}

function mode(numbers: number[]): number {
  const counts = new Map<number, number>();
  for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
  let best = numbers[0];
  let bestCount = 0;
  for (const [n, count] of counts) {
    if (count > bestCount) {
      best = n;
      bestCount = count;
    }
  }
  return best;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Reconstructs paragraph/heading structure from pdf.js's positioned text
 * items. Real extraction returns individual fragments with x/y coordinates,
 * not clean paragraphs, so this uses two independent signals - validated
 * against real extracted data, not guessed - to detect where a new
 * paragraph starts:
 *   - an unusually large vertical gap since the previous line (the
 *     blank-line style of paragraph separation), or
 *   - a first-line indent past the page's dominant left margin, on a line
 *     that follows a real line break (the more common novel-typesetting
 *     style: indent alone, no extra gap).
 * A line whose height is noticeably larger than the page's dominant
 * body-text height is treated as a heading instead of a paragraph.
 *
 * Returns '' for a page with no real text at all - callers decide what (if
 * anything) that means; this function doesn't itself render a placeholder
 * message. By construction (see classifyAndRenderPage below) this is only
 * ever reached for a page that's already been confirmed to have no
 * qualifying image/vector-art content either, so '' here means "genuinely
 * nothing to show", not "image page, skipped".
 */
function reconstructPage(items: PositionedTextItem[]): string {
  return renderBlocks(reconstructBlocks(items));
}

type ReflowBlock = { type: 'heading' | 'paragraph'; text: string; top: number; bottom: number };

const ASCENT_SHARE = 0.85;
const DESCENT_SHARE = 0.25;

function reconstructBlocks(items: PositionedTextItem[]): ReflowBlock[] {
  const clean = items.filter((item) => item.str.trim().length > 0);
  if (clean.length === 0) {
    return [];
  }

  const leftMargin = mode(clean.map((item) => Math.round(item.x)));
  const gaps: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    gaps.push(Math.round(clean[i - 1].y - clean[i].y));
  }
  const positiveGaps = gaps.filter((gap) => gap > 0);
  const lineHeight = positiveGaps.length > 0 ? mode(positiveGaps) : 14;
  const bodyHeight = mode(clean.map((item) => Math.round(item.height)));

  const blocks: ReflowBlock[] = [];
  let current: ReflowBlock | null = null;
  let prevItem: PositionedTextItem | null = null;
  const extent = (item: PositionedTextItem) => ({ top: item.y + item.height * ASCENT_SHARE, bottom: item.y - item.height * DESCENT_SHARE });
  const widen = (block: ReflowBlock, item: PositionedTextItem) => {
    const e = extent(item);
    block.top = Math.max(block.top, e.top);
    block.bottom = Math.min(block.bottom, e.bottom);
  };

  for (const item of clean) {
    const text = item.str.trim();
    const isIndented = Math.round(item.x) > leftMargin + 5;
    const gapFromPrev = prevItem ? Math.round(prevItem.y - item.y) : null;
    const bigGap = gapFromPrev !== null && gapFromPrev > lineHeight * 1.35;
    const isHeading = Math.round(item.height) > bodyHeight * 1.2;
    const startsNewParagraph = current === null || bigGap || (isIndented && prevItem?.hasEOL === true);

    if (isHeading) {
      if (current) blocks.push(current);
      blocks.push({ type: 'heading', text, ...extent(item) });
      current = null;
    } else if (startsNewParagraph) {
      if (current) blocks.push(current);
      current = { type: 'paragraph', text, ...extent(item) };
    } else if (current) {
      current.text += ' ' + text;
      widen(current, item);
    } else {
      current = { type: 'paragraph', text, ...extent(item) };
    }

    prevItem = item;
  }
  if (current) blocks.push(current);
  return blocks;
}

function blockHtml(block: ReflowBlock): string {
  const tag = block.type === 'heading' ? 'h2' : 'p';
  return `<${tag}>${escapeHtml(block.text)}</${tag}>`;
}

function renderBlocks(blocks: ReflowBlock[]): string {
  return blocks.map(blockHtml).join('\n');
}

// ---------------------------------------------------------------------------
// Textless-page classification.
//
// getTextContent() is already fetched for every page to reconstruct its
// text (unchanged from before this milestone), so counting non-whitespace
// characters from the items it returns costs nothing extra. getOperatorList
// - the only new, non-trivial call this adds - is gated behind that count:
// it only ever runs for a page with fewer than TEXTLESS_CHAR_THRESHOLD real
// characters, so a normal text page's per-page cost is unchanged.
// ---------------------------------------------------------------------------

const TEXTLESS_CHAR_THRESHOLD = 20;

// A page is classified as "mostly a picture" once a single image's
// displayed footprint covers more than this fraction of the page - chosen
// comfortably above half so a page with, say, one photo occupying the top
// 40% and a short caption underneath doesn't trip it, while a cover or
// full-bleed illustration (which in practice covers 90-100%) clearly does.
const IMAGE_COVERAGE_THRESHOLD = 0.55;

export type TextlessPageKind = 'image' | 'other' | 'none';

type Matrix = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

/** Composes two PDF content-stream matrices: applies `m` first, then `into`. */
function composeMatrix(m: Matrix, into: Matrix): Matrix {
  return [
    m[0] * into[0] + m[1] * into[2],
    m[0] * into[1] + m[1] * into[3],
    m[2] * into[0] + m[3] * into[2],
    m[2] * into[1] + m[3] * into[3],
    m[4] * into[0] + m[5] * into[2] + into[4],
    m[4] * into[1] + m[5] * into[3] + into[5],
  ];
}

/**
 * The area (in page user-space units²) that the unit square [0,1]×[0,1]
 * covers once transformed by `m` - i.e. the determinant of its linear part.
 * An image is always painted into that unit square by the time a paint op
 * runs, so this is exactly the image's displayed footprint, with no need to
 * know its intrinsic pixel size.
 */
function unitSquareArea(m: Matrix): number {
  return Math.abs(m[0] * m[3] - m[1] * m[2]);
}

const IMAGE_PAINT_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintInlineImageXObjectGroup,
]);

// Anything else that actually puts ink on the page (fills, strokes, shading,
// stencil/soft image masks used for bullets/logos/scanned bitonal content) -
// as opposed to state-setting ops (save/restore/transform/setFont/...) that
// never themselves paint anything. A page with only text ops below the char
// threshold and none of these is genuinely blank; a page with any of these
// but no single image over the coverage threshold is "vector art" and still
// worth rasterizing (e.g. a page-decoration border, a diagram, a logo too
// small/odd-shaped to read as a qualifying "image").
// Fill/stroke-family op codes - kept as a defensive fallback (see
// classifyTextlessPage's doc comment below for why these almost never
// actually appear as *standalone* fnArray entries in practice).
const OTHER_PAINT_OPS = new Set<number>([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.stroke,
  OPS.closeStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
  OPS.shadingFill,
  OPS.paintImageMaskXObject,
  OPS.paintImageMaskXObjectGroup,
  OPS.paintImageMaskXObjectRepeat,
  OPS.paintSolidColorImageMask,
  OPS.rawFillPath,
]);

/**
 * Classifies a textless (or near-textless) page by walking its operator
 * list once, tracking the current transformation matrix (via a save/
 * restore stack, same model the content stream itself uses) so an image
 * paint op's displayed coverage can be computed cheaply - O(operator
 * count), no canvas, no actual rendering. This is the "how is >55% image
 * coverage detected" answer: the matrix in effect at the moment of a
 * paintImageXObject-family op, applied to the unit square, gives the exact
 * parallelogram the image is drawn into; its area divided by the page's own
 * area (independent of rotation, since rotation preserves area) is the
 * coverage fraction.
 *
 * Vector art (a fill/stroke with no qualifying image) is detected via
 * OPS.constructPath, not via OPS.fill/OPS.stroke directly - confirmed
 * empirically against pdf.js's own operator list output: it consolidates a
 * content stream's path-construction operators *and* the terminal paint
 * operator that follows them (fill, stroke, fill-and-stroke, ...) into one
 * constructPath entry, whose own first argument carries which paint
 * variant it is - fill/stroke never show up as their own separate fnArray
 * entries for an ordinary painted path. A constructPath entry's presence
 * is therefore already "something was drawn" on its own; the separate
 * OTHER_PAINT_OPS check above is kept only as a defensive fallback for
 * whatever edge case might emit one of those standalone instead (none
 * observed in testing). Treating every constructPath as "paint" slightly
 * over-detects a purely-invisible clip-only path as vector art, but that's
 * a harmless false positive (rasterizing a page that's actually blank
 * looks the same as not rasterizing it) rather than the much worse
 * alternative of under-detecting real vector content and hiding it.
 */
export function classifyTextlessPage(opList: { fnArray: number[]; argsArray: unknown[] }, pageAreaUnits: number): TextlessPageKind {
  let ctm: Matrix = IDENTITY_MATRIX;
  const stack: Matrix[] = [];
  let maxImageCoverage = 0;
  let hasOtherPaint = false;

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    if (fn === OPS.save) {
      stack.push(ctm);
    } else if (fn === OPS.restore) {
      ctm = stack.pop() ?? IDENTITY_MATRIX;
    } else if (fn === OPS.transform) {
      const args = opList.argsArray[i] as Matrix;
      ctm = composeMatrix(args, ctm);
    } else if (IMAGE_PAINT_OPS.has(fn)) {
      if (pageAreaUnits > 0) {
        const coverage = unitSquareArea(ctm) / pageAreaUnits;
        if (coverage > maxImageCoverage) maxImageCoverage = coverage;
      }
    } else if (fn === OPS.constructPath || OTHER_PAINT_OPS.has(fn)) {
      hasOtherPaint = true;
    }
  }

  if (maxImageCoverage > IMAGE_COVERAGE_THRESHOLD) return 'image';
  if (hasOtherPaint || maxImageCoverage > 0) return 'other';
  return 'none';
}

/**
 * Builds the raster-page placeholder markup directly, outside of and after
 * any DOMPurify pass - not through it. DOMPurify's ALLOWED_ATTR has no `id`
 * (and ALLOW_DATA_ATTR is false), so routing this through the sanitizer
 * would strip the one attribute the lazy-loader needs to find this element
 * later. That's safe here specifically because every value below is a
 * finite number this app itself computed (a loop counter; page.getViewport
 * dimensions), validated and rounded before being concatenated - never a
 * string that passed through anywhere an attacker-controlled PDF could
 * inject markup, quotes, or attributes.
 *
 * Sized from page.getViewport({scale:1}), not the raw MediaBox: the
 * viewport already accounts for the page's /Rotate entry and any CropBox,
 * so a rotated or cropped page still gets the correct on-screen aspect
 * ratio. The aspect-ratio box this renders reserves the final height up
 * front, before any image data exists, so nothing shifts later when the
 * lazy loader fills in the real <img src>.
 */
export function buildPagePlaceholder(pageNumber: number, widthUnits: number, heightUnits: number): string {
  const safePage = Number.isFinite(pageNumber) && pageNumber > 0 ? Math.round(pageNumber) : 0;
  const safeWidth = Number.isFinite(widthUnits) && widthUnits > 0 ? widthUnits : 1;
  const safeHeight = Number.isFinite(heightUnits) && heightUnits > 0 ? heightUnits : 1;
  const ratio = `${safeWidth.toFixed(2)}/${safeHeight.toFixed(2)}`;
  return `<figure class="pdf-page" id="pdf-page-${safePage}" style="aspect-ratio:${ratio}"><img class="pdf-page-img" alt="" draggable="false"/></figure>`;
}

/**
 * M2b: whether pictures on pages that have text are placed in the reflowed text (see the Phase 3B result in the blueprint).
 * Everything it does is behind this switch: off, a page is exactly what it was before.
 */
let pdfImagePlacementOn = true;
export function setPdfImagePlacement(on: boolean): void {
  pdfImagePlacementOn = on;
}

/**
 * What a text page with pictures that cannot be placed with confidence becomes. 'text' (the default): the page stays exactly what
 * it has always been - reflowed, readable, searchable text, without the picture. 'raster': the page is shown rasterized by M2a's
 * renderer, so the picture and the layout are there but the text is a picture of an A4 page, unreadable at phone width (about
 * 6 CSS px, not reflowed, not zoomable, not highlightable by search): off by default for that reason.
 */
export type PdfFallbackPolicy = 'raster' | 'text';
let pdfFallbackPolicy: PdfFallbackPolicy = 'text';
export function setPdfFallbackPolicy(policy: PdfFallbackPolicy): void {
  pdfFallbackPolicy = policy;
}
export function pdfImagePlacementEnabled(): boolean {
  return pdfImagePlacementOn;
}

/** What a text page's pictures did (for the verification harness and the findings; the reader does not read it). */
export interface M2bOutcome {
  outcome: 'text' | 'placed' | 'fallback';
  /** Why a page fell back. */
  reason?: string;
  /** Pictures placed. */
  figures?: number;
}

/** What the page loader needs to place pictures: the book's image store, and a way to get a picture's bytes again later. */
export interface PageImageContext {
  store: ImageStore;
  /** Which pictures keep turning up across pages (decoration: never placed). Small fingerprints only. */
  repeats: RepeatedImageTracker;
  /** The bytes of the picture painted by operator `opIndex` of page `pageNumber`, encoded again (the lightbox's full-detail read). */
  reread(pageNumber: number, opIndex: number): Promise<Uint8Array | null>;
}

/**
 * Like buildPagePlaceholder, for a page that has text and could not be reflowed with its pictures: shown rasterized (M2a's
 * renderer), but NOT counted as a scanned page - its class is `pdf-page pdf-page-mixed`, which pageKindOfHtml does not read as a
 * picture page, so the scanned-book notice is not fed by it.
 */
export function buildMixedPagePlaceholder(pageNumber: number, widthUnits: number, heightUnits: number): string {
  return buildPagePlaceholder(pageNumber, widthUnits, heightUnits).replace('class="pdf-page"', 'class="pdf-page pdf-page-mixed"');
}

const SAFE_SRC = /^[A-Za-z0-9:/#._-]+$/;

function figureHtml(info: RegisteredImage, widthShare: number): string | null {
  if (!SAFE_SRC.test(info.url) || !info.width || !info.height) return null;
  const w = Math.round(info.width);
  const h = Math.round(info.height);
  // The figure is not part of the book's blocks (data-vach-ui, as for the table adapter's chrome): the block numbers saved reading
  // positions are counted in are exactly the text blocks, with or without pictures.
  return `<figure class="pdf-figure" data-vach-ui="1" style="width:${(widthShare * 100).toFixed(1)}%"><img src="${info.url}" alt="" width="${w}" height="${h}" style="aspect-ratio:${w} / ${h}" loading="lazy" decoding="async"/></figure>`;
}

function textBoxes(items: PositionedTextItem[], dx: number, dy: number): TextBox[] {
  return items.map((i) => ({ str: i.str, x0: i.x - dx, x1: i.x - dx + i.width, y0: i.y - dy - i.height * DESCENT_SHARE, y1: i.y - dy + i.height * ASCENT_SHARE }));
}

async function figureBytes(page: PDFPageProxy, opList: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }, opIndex: number): Promise<Awaited<ReturnType<typeof encodeImageObject>>> {
  const args = opList.argsArray[opIndex] as unknown[];
  const fn = opList.fnArray[opIndex];
  const inline = fn === OPS.paintInlineImageXObject || fn === OPS.paintInlineImageXObjectGroup;
  const object = inline ? args[0] : await getImageObject(page, String(args[0]));
  return encodeImageObject(object, MAX_ENCODED_SIDE);
}

/**
 * M2b for one text page: null when the page has no qualifying picture (the caller does exactly what it always did), otherwise
 * the page with its pictures placed between the reflowed blocks, or the page rasterized when placing them would be a guess.
 */
function planPicturesFor(page: PDFPageProxy, items: PositionedTextItem[], opList: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }, scanned?: PaintedImage[]): { plan: PagePlan; painted: PaintedImage[]; blocks: ReflowBlock[] } {
  const painted = scanned ?? scanPageImages(opList);
  const blocks = reconstructBlocks(items);
  if (painted.length === 0) return { plan: { kind: 'none', dropped: 0 }, painted, blocks };
  const [vx0, vy0, vx1, vy1] = page.view;
  const shift = (image: PaintedImage): PaintedImage => ({ ...image, box: { x0: image.box.x0 - vx0, x1: image.box.x1 - vx0, y0: image.box.y0 - vy0, y1: image.box.y1 - vy0 } });
  const extents: BlockExtent[] = blocks.map((b) => ({ top: b.top - vy0, bottom: b.bottom - vy0 }));
  const plan = planPageImages(painted.map(shift), textBoxes(items, vx0, vy0), extents, { width: vx1 - vx0, height: vy1 - vy0, rotate: page.rotate });
  return { plan, painted, blocks };
}

/** For the tests and the findings: what M2b would make of a page (its text and pictures read the way the reader reads them). */
export async function planPagePictures(page: PDFPageProxy, repeats?: RepeatedImageTracker, pageNumber = 0): Promise<PagePlan> {
  const textContent = await page.getTextContent();
  const items: PositionedTextItem[] = textContent.items.map((raw) => {
    const item = raw as { str: string; transform: number[]; height: number; width: number; hasEOL?: boolean };
    return { str: item.str, x: item.transform[4], y: item.transform[5], height: item.height, hasEOL: item.hasEOL ?? false, width: item.width };
  });
  const opList = await page.getOperatorList();
  const scanned = repeats ? await withoutDecoration(page, opList, pageNumber, repeats) : undefined;
  return planPicturesFor(page, items, opList, scanned).plan;
}

/**
 * The pictures of a page without the decoration: pictures that keep turning up on other pages (a logo, a watermark, header or footer art)
 * are left out before anything is decided, so a logo beside the running header no longer sends the page to the fallback and is never placed.
 */
async function withoutDecoration(page: PDFPageProxy, opList: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }, pageNumber: number, repeats: RepeatedImageTracker): Promise<PaintedImage[]> {
  const [vx0, vy0, vx1, vy1] = page.view;
  const geometry = { width: vx1 - vx0, height: vy1 - vy0, rotate: page.rotate };
  const kept: PaintedImage[] = [];
  for (const image of scanPageImages(opList)) {
    if (isCandidateFigure({ ...image, box: { x0: image.box.x0 - vx0, x1: image.box.x1 - vx0, y0: image.box.y0 - vy0, y1: image.box.y1 - vy0 } }, geometry)) {
      const args = opList.argsArray[image.opIndex] as unknown[];
      const object = image.inline ? args[0] : await getImageObject(page, String(args[0]));
      const fingerprint = object ? imageFingerprint(object) : null;
      if (fingerprint && repeats.note(fingerprint, pageNumber)) continue;
    }
    kept.push(image);
  }
  return kept;
}

async function placePageImages(page: PDFPageProxy, pageNumber: number, items: PositionedTextItem[], context: PageImageContext): Promise<PdfPage | null> {
  const opList = await page.getOperatorList();
  const figures = await withoutDecoration(page, opList, pageNumber, context.repeats);
  const { plan, painted, blocks } = planPicturesFor(page, items, opList, figures);
  if (painted.length === 0) return null;
  const viewport = page.getViewport({ scale: 1 });
  if (plan.kind === 'none') return null;
  const fallback = (reason: string): PdfPage => {
    if (pdfFallbackPolicy === 'text') {
      const raw = renderBlocks(blocks);
      const html = raw ? sanitizePlainTextOnly(raw) : '';
      return { html, pageKind: html ? 'text' : 'blank', m2b: { outcome: 'fallback', reason } };
    }
    return { html: buildMixedPagePlaceholder(pageNumber, viewport.width, viewport.height), pageKind: 'text', m2b: { outcome: 'fallback', reason } };
  };
  if (plan.kind === 'fallback') return fallback(plan.reason);

  const markup = new Map<PlacedFigure, string>();
  for (const figure of plan.figures) {
    const encoded = await figureBytes(page, opList, figure.image.opIndex);
    if (!encoded) return fallback('image-unavailable');
    const opIndex = figure.image.opIndex;
    let first: Uint8Array | null = encoded.bytes;
    const info = context.store.register(`pdf:${pageNumber}:${opIndex}`, encoded.bytes, encoded.mime, {
      // The first read is the display downscale, which has the bytes in hand; any later one (the lightbox) takes the picture from the document again.
      read: async () => {
        if (first) {
          const bytes = first;
          first = null;
          return bytes;
        }
        const again = await context.reread(pageNumber, opIndex);
        if (!again) throw new Error('the picture is no longer in the document');
        return again;
      },
    });
    const html = figureHtml(info, figure.widthShare);
    if (!html) return fallback('image-unavailable');
    markup.set(figure, html);
  }
  const parts: string[] = [];
  for (let i = 0; i <= blocks.length; i++) {
    for (const figure of plan.figures) if (figure.before === i) parts.push(markup.get(figure)!);
    if (i < blocks.length) parts.push(sanitizePlainTextOnly(blockHtml(blocks[i])));
  }
  return { html: parts.join('\n'), pageKind: 'text', m2b: { outcome: 'placed', figures: plan.figures.length } };
}

export async function classifyAndRenderPage(page: PDFPageProxy, pageNumber: number, images?: PageImageContext | null): Promise<PdfPage> {
  const textContent = await page.getTextContent();
  const items: PositionedTextItem[] = textContent.items.map((raw) => {
    const item = raw as { str: string; transform: number[]; height: number; width: number; hasEOL?: boolean };
    return {
      str: item.str,
      x: item.transform[4],
      y: item.transform[5],
      height: item.height,
      hasEOL: item.hasEOL ?? false,
      width: item.width,
    };
  });

  const nonWhitespaceChars = items.reduce((n, item) => n + item.str.replace(/\s+/g, '').length, 0);

  if (nonWhitespaceChars < TEXTLESS_CHAR_THRESHOLD) {
    const opList = await page.getOperatorList();
    const viewport = page.getViewport({ scale: 1 });
    const kind = classifyTextlessPage(opList, viewport.width * viewport.height);
    if (kind !== 'none') {
      return { html: buildPagePlaceholder(pageNumber, viewport.width, viewport.height), pageKind: 'raster' };
    }
  } else if (images && pdfImagePlacementOn) {
    images.repeats.pageSeen(pageNumber);
    const placed = await placePageImages(page, pageNumber, items, images);
    if (placed) return placed;
  }

  const rawHtml = reconstructPage(items);
  const html = rawHtml ? sanitizePlainTextOnly(rawHtml) : '';
  return { html, pageKind: html ? 'text' : 'blank' };
}

/** The placeholder shown for a page whose text could not be extracted. */
export const PAGE_ERROR_HTML = '<p class="chapter-error">[This page could not be loaded]</p>';

export interface PdfPage {
  html: string;
  pageKind: PageKind;
  /** What M2b did with the page's pictures; absent for a page it did not look at. */
  m2b?: M2bOutcome;
}

/**
 * Extracts one page (0-based index) into reader HTML. Never throws for a bad page: it becomes a placeholder, as it always
 * has. pdf.js's per-page caches are released as soon as the page has been read - independent of, and ahead of, any later
 * on-demand rasterization of a raster page, which re-fetches the page proxy itself.
 */
/**
 * How long one page may take. A hostile (or merely monstrous) page can keep pdf.js busy for minutes, and pages are extracted one at a
 * time: without this the book never opened, not even its good first page. After this the page is the error placeholder and the next one goes on
 * (pdf.js's worker cannot be preempted, so a page that is truly stuck can still slow the ones behind it).
 */
export const PAGE_EXTRACTION_TIMEOUT_MS = 15_000;

export async function extractPage(doc: PDFDocumentProxy, pageIndex: number, images: PageImageContext | null = null, timeoutMs = PAGE_EXTRACTION_TIMEOUT_MS): Promise<PdfPage> {
  const held: { page: PDFPageProxy | null } = { page: null };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Asking the worker for the page is timed too: a busy worker does not answer that either.
    const read = doc.getPage(pageIndex + 1).then((got) => {
      held.page = got;
      return classifyAndRenderPage(got, pageIndex + 1, images);
    });
    read.catch(() => {}); // if it loses the race it may still fail later; nobody is waiting for it then
    const timedOut = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const result = await Promise.race([read, timedOut]);
    if (result === null) {
      console.error('[pdf] page', pageIndex + 1, 'took more than', timeoutMs, 'ms; showing it as unreadable and moving on');
      return { html: PAGE_ERROR_HTML, pageKind: 'text' };
    }
    return result;
  } catch (err) {
    console.error('[pdf] failed to parse page', pageIndex + 1, err);
    return { html: PAGE_ERROR_HTML, pageKind: 'text' };
  } finally {
    clearTimeout(timer);
    held.page?.cleanup();
  }
}

/** The document's own title (its metadata), or `fallbackTitle`. */
async function documentTitle(doc: PDFDocumentProxy, fallbackTitle: string): Promise<string> {
  try {
    const metadata = await doc.getMetadata();
    const infoTitle = (metadata.info as { Title?: string } | undefined)?.Title;
    if (infoTitle && infoTitle.trim()) return infoTitle.trim();
  } catch {
    // Metadata is optional - fall back to the file name silently.
  }
  return fallbackTitle;
}

// ---------------------------------------------------------------------------
// On-demand page rasterization.
//
// Resolution cap: min(640, viewport width in CSS px) × min(devicePixelRatio,
// 2), hard-capped at 1600px wide - generous for a phone screen at 2x density
// while bounding a desktop-width Chromium window. At the common case (a
// phone-width viewport, dpr 2) that's a 1280px-wide raster.
//
// MAX_PIXELS additionally caps the total width×height product - a width cap
// alone doesn't bound memory for an unusually tall/narrow page, where height
// could otherwise grow far past what the width cap implies. The value
// matters: an ordinary A4-ish portrait page (height/width ~= 1.41) at the
// 1280px width cap is already ~1280x1810 = ~2.32M px, so the budget has to
// sit comfortably above that or it would shrink every normal portrait page
// below its intended width-cap resolution, defeating the point of that cap.
// 2.6 megapixels clears ordinary portraits (up to height/width ~= 2.0 at the
// 1280px cap) without shrinking them, while still giving genuinely unusual
// aspect ratios (e.g. a 1:10 banner-shaped scan) a real ceiling - caps a
// single decoded RGBA bitmap at ~10.4MB (width x height x 4 bytes/px). See
// the Milestone 2 verification report for measured per-page JPEG size and
// Chromium heap usage against this cap.
// ---------------------------------------------------------------------------

const BASE_WIDTH_CAP_PX = 640;
const MAX_DEVICE_PIXEL_RATIO = 2;
const ABSOLUTE_WIDTH_CAP_PX = 1600;
const MAX_PIXELS = 2_600_000;
const JPEG_QUALITY = 0.75;

export function computeRasterTargetSize(
  nativeWidthUnits: number,
  nativeHeightUnits: number,
  viewportWidthPx: number,
  devicePixelRatio: number,
): { width: number; height: number; scale: number } {
  const dpr = Math.max(1, Math.min(devicePixelRatio, MAX_DEVICE_PIXEL_RATIO));
  let targetWidth = Math.min(Math.min(BASE_WIDTH_CAP_PX, Math.max(1, viewportWidthPx)) * dpr, ABSOLUTE_WIDTH_CAP_PX);
  const aspect = nativeHeightUnits / Math.max(1, nativeWidthUnits);
  let targetHeight = targetWidth * aspect;

  let roundDown = false;
  if (targetWidth * targetHeight > MAX_PIXELS) {
    const shrink = Math.sqrt(MAX_PIXELS / (targetWidth * targetHeight));
    targetWidth *= shrink;
    targetHeight *= shrink;
    // Rounding each dimension independently can push their product back
    // over MAX_PIXELS by a few pixels (two numbers rounded up at once) -
    // floor instead of round once the cap has actually engaged, so the
    // post-rounding product never exceeds the budget it was computed to.
    roundDown = true;
  }

  const width = Math.max(1, roundDown ? Math.floor(targetWidth) : Math.round(targetWidth));
  const height = Math.max(1, roundDown ? Math.floor(targetHeight) : Math.round(targetHeight));
  return { width, height, scale: width / Math.max(1, nativeWidthUnits) };
}

function estimateDataUrlByteLength(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx === -1 ? dataUrl : dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export interface PdfPageImageResult {
  dataUrl: string;
  byteLength: number;
  width: number;
  height: number;
}

export interface PendingPdfRender {
  promise: Promise<PdfPageImageResult | null>;
  cancel: () => void;
}

function renderPageImageImpl(
  doc: PDFDocumentProxy,
  pageNumber: number,
  viewportWidthPx: number,
  devicePixelRatio: number,
): PendingPdfRender {
  let cancelled = false;
  let renderTask: { cancel: (extraDelay?: number) => void } | null = null;

  const promise = (async (): Promise<PdfPageImageResult | null> => {
    const page = await doc.getPage(pageNumber);
    try {
      if (cancelled) return null;

      const nativeViewport = page.getViewport({ scale: 1 });
      const { width, height, scale } = computeRasterTargetSize(
        nativeViewport.width,
        nativeViewport.height,
        viewportWidthPx,
        devicePixelRatio,
      );
      const renderViewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      if (cancelled) return null;
      const task = page.render({ canvas, viewport: renderViewport });
      renderTask = task;
      try {
        await task.promise;
      } catch (err) {
        if (cancelled) return null;
        throw err;
      }
      if (cancelled) return null;

      const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
      return { dataUrl, byteLength: estimateDataUrlByteLength(dataUrl), width: canvas.width, height: canvas.height };
    } finally {
      page.cleanup();
    }
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      renderTask?.cancel();
    },
  };
}

export interface PdfHandle {
  /** The document's title (metadata), or the file name. */
  title: string;
  /** Number of pages. Known as soon as the document is open, before any page is read. */
  numPages: number;
  /**
   * Extracts one page (0-based) into reader HTML, only when asked: nothing is read ahead. Pages are extracted one at a
   * time, most urgent first (`priority`), and shared if asked for twice. Rejects with PageCancelledError when the page was
   * dropped by cancelPending() before it started.
   */
  loadPage(pageIndex: number, priority?: number): Promise<PdfPage>;
  /**
   * Hands over the book's ImageStore, so that pictures on text pages (M2b) can be placed in them. A load with a negative priority
   * (the search index) never places pictures: it gets exactly the text the page has always had.
   */
  attachImageStore?(store: ImageStore): void;
  /** Drops the pages that were asked for but have not started: the reader moved on and does not need them. */
  cancelPending(): number;
  /** Title, total, then the pages from `startIndex` (0-based) on, one at a time, as they are extracted. */
  streamChapters(startIndex?: number): AsyncGenerator<ParseEvent>;
  /**
   * The document's outline (bookmarks) as a table of contents whose
   * `chapterIndex` is the page index (0-based; the reader's chapter k is page
   * k + 1). Empty when the PDF has none. Never rejects.
   */
  getOutline(): Promise<TocItem[]>;
  /**
   * Rasterizes one page on demand. viewportWidthPx/devicePixelRatio are
   * passed in (rather than read from `window` here) purely for
   * testability; production callers pass the real live values at the
   * moment of each call, so the resolution cap reflects the actual device,
   * not whatever it was when the PDF was first opened.
   */
  renderPageImage(pageNumber: number, viewportWidthPx: number, devicePixelRatio: number): PendingPdfRender;
  /** Releases the underlying PDFDocumentProxy. Call once, on unmount. */
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Outline (bookmarks) -> table of contents
// ---------------------------------------------------------------------------

/** The part of a pdf.js outline node this needs (pdf.js's own type has more). */
export interface PdfOutlineNode {
  title?: string;
  /** A named destination, an explicit destination array, or null (a URL or action only). */
  dest?: string | readonly unknown[] | null;
  items?: readonly PdfOutlineNode[];
}

/** The two document lookups that turn a destination into a page. */
export interface PdfDestinationResolver {
  getDestination(name: string): Promise<readonly unknown[] | null>;
  getPageIndex(pageRef: unknown): Promise<number>;
}

async function pageIndexOf(dest: PdfOutlineNode['dest'], resolver: PdfDestinationResolver, pageCount: number): Promise<number | null> {
  try {
    const explicit = typeof dest === 'string' ? await resolver.getDestination(dest) : (dest ?? null);
    const target = explicit?.[0];
    if (target === undefined || target === null) return null;
    // An explicit destination names its page by reference (a {num, gen} object), or, in rare files, by index.
    const index = typeof target === 'number' ? target : await resolver.getPageIndex(target);
    return Number.isInteger(index) && index >= 0 && index < pageCount ? index : null;
  } catch {
    return null;
  }
}

/**
 * Resolves a PDF outline into TocItems. Entries whose destination cannot be
 * resolved to a page of this document (a web link, a broken reference) are
 * dropped, unless they have entries beneath them, in which case they open the
 * first of those. A missing title becomes "Page N".
 */
export async function resolvePdfOutline(nodes: readonly PdfOutlineNode[] | null | undefined, resolver: PdfDestinationResolver, pageCount: number): Promise<TocItem[]> {
  let counter = 0;
  async function build(list: readonly PdfOutlineNode[], depth: number): Promise<TocItem[]> {
    const out: TocItem[] = [];
    for (const node of list) {
      const own = await pageIndexOf(node.dest, resolver, pageCount);
      const children = await build(node.items ?? [], depth + 1);
      const chapterIndex = own ?? children[0]?.chapterIndex;
      if (chapterIndex === undefined) continue;
      const title = (node.title ?? '').replace(/\s+/g, ' ').trim() || `Page ${chapterIndex + 1}`;
      out.push({ id: '', title, chapterIndex, depth, children });
    }
    return out;
  }
  const items = await build(nodes ?? [], 0);
  const number = (list: TocItem[]) => {
    for (const item of list) {
      item.id = `t${counter++}`;
      number(item.children);
    }
  };
  number(items);
  return items;
}

/**
 * Opens a PDF and returns a handle that can both stream its pages as text/
 * placeholder HTML and, later, rasterize any page on demand - the
 * PDFDocumentProxy this opens is kept alive in the closure below for that
 * later on-demand use, not just for the duration of the initial streaming
 * pass, until destroy() is called (by the reader screen, on unmount).
 *
 * Bytes come from `source` through a PDFDataRangeTransport: pdf.js requests
 * only the ranges it needs and the whole file is never held as a Base64
 * string or a second full-size copy on the main thread. (pdf.js itself
 * still allocates a full-length buffer in its worker; only the ranges that
 * were asked for are ever filled in, and a page's text is only extracted
 * when the reader asks for that page - loadPage - so what is touched follows
 * the reader, not the file.)
 */
export async function openPdf(source: FileSource, fallbackTitle: string): Promise<PdfHandle> {
  const initialLength = Math.min(source.size, PDF_INITIAL_BYTES);
  const initialData = await source.read(0, initialLength);
  const transport = new BridgeRangeTransport(source.size, initialData, initialLength >= source.size, source.read);

  const loadingTask = pdfjsLib.getDocument({
    range: transport,
    rangeChunkSize: PDF_RANGE_CHUNK_BYTES,
    // Ask for ranges on demand only (no background fetch of the whole rest
    // of the file) and don't use the progressive "stream" mode, which would
    // make pdf.js ignore the line above.
    disableAutoFetch: true,
    disableStream: true,
  });
  transport.onFatal = () => {
    loadingTask.destroy().catch((err) => console.error('[pdf] destroy after bridge failure failed', err));
  };

  let doc: PDFDocumentProxy;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    if (transport.fatalError) throw transport.fatalError;
    // No onPassword callback is passed above - there's no password-entry UI
    // yet - so pdf.js rejects immediately for any encrypted PDF with a
    // PasswordException (identified by .name, since importing the class
    // itself just to instanceof-check it isn't worth the extra coupling).
    // Without this, the raw rejection (whatever pdf.js's own message
    // happens to be for this pdf.js/engine combination) would reach the
    // user verbatim via ReaderScreen's generic catch-all.
    if (err instanceof Error && err.name === 'PasswordException') {
      throw new Error("This PDF is password-protected and can't be opened");
    }
    // pdf.js's own wording ("InvalidPDFException: Invalid PDF structure.") is for developers.
    const known = describeOpenError(err);
    throw err instanceof Error && known !== err.message ? new Error(known) : err;
  }

  if (doc.numPages === 0) {
    loadingTask.destroy().catch((err) => console.error('[pdf] destroy after an empty document failed', err));
    throw new Error('This PDF has no pages');
  }
  const title = await documentTitle(doc, fallbackTitle);

  let destroyed = false;
  // One page at a time, the most urgent first (see PdfPageExtractor): pdf.js extracts in a single worker anyway.
  let imageStore: ImageStore | null = null;
  const imageContext: PageImageContext = {
    repeats: new RepeatedImageTracker(),
    get store() {
      return imageStore!;
    },
    reread: async (pageNumber, opIndex) => {
      let again: PDFPageProxy | null = null;
      try {
        again = await doc.getPage(pageNumber);
        const opList = await again.getOperatorList();
        const encoded = await figureBytes(again, opList, opIndex);
        return encoded ? encoded.bytes : null;
      } catch (err) {
        console.error('[pdf] could not read a picture again', err);
        return null;
      } finally {
        again?.cleanup();
      }
    },
  };
  const extractor = new PdfPageExtractor<PdfPage>(async (pageIndex, variant) => {
    const result = await extractPage(doc, pageIndex, variant === 0 && imageStore ? imageContext : null);
    // A failed read of the file is not "this page is bad": say what really went wrong, once.
    if (transport.fatalError) throw transport.fatalError;
    return result;
  });

  return {
    title,
    numPages: doc.numPages,
    loadPage(pageIndex, priority = 0) {
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= doc.numPages) {
        return Promise.reject(new RangeError(`No page ${pageIndex + 1} (this PDF has ${doc.numPages})`));
      }
      return extractor.load(pageIndex, priority, priority < 0 ? 1 : 0);
    },
    attachImageStore(store) {
      imageStore = store;
    },
    cancelPending() {
      return extractor.cancelPending();
    },
    async *streamChapters(startIndex = 0) {
      yield { type: 'title', title } as ParseEvent;
      // doc.numPages is known the moment the document loads, before any page is actually extracted.
      yield { type: 'total', count: doc.numPages } as ParseEvent;
      for (let pageIndex = Math.max(0, startIndex); pageIndex < doc.numPages; pageIndex++) {
        const { html, pageKind } = await extractor.load(pageIndex);
        yield { type: 'chapter', html, pageKind } as ParseEvent;
      }
    },
    async getOutline() {
      try {
        const outline = (await doc.getOutline()) as readonly PdfOutlineNode[] | null;
        if (!outline || outline.length === 0) return [];
        return await resolvePdfOutline(
          outline,
          {
            getDestination: (name) => doc.getDestination(name),
            getPageIndex: (ref) => doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]),
          },
          doc.numPages,
        );
      } catch (err) {
        console.error('[pdf] could not read the outline', err);
        return [];
      }
    },
    renderPageImage(pageNumber, viewportWidthPx, devicePixelRatio) {
      return renderPageImageImpl(doc, pageNumber, viewportWidthPx, devicePixelRatio);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      extractor.destroy();
      transport.abort();
      // PDFDocumentProxy itself has no destroy() - releasing the document
      // (worker thread, transport, cached pages) goes through its
      // loadingTask, per pdf.js's own API. Fire-and-forget: callers (the
      // reader screen's unmount cleanup) don't need to await this.
      doc.loadingTask.destroy().catch((err) => console.error('[pdf] destroy failed', err));
    },
  };
}
