// M2b spike: pictures on PDF pages that have text.
//
// A page that has text is reflowed (pdf.ts reconstructPage) and, until now, its pictures were simply lost: only a page with next
// to no text was ever looked at for images (M2a, classifyTextlessPage). This module finds the pictures of a text page, decides
// whether they can be put back in the reflowed text with confidence, and where - or says the page is too ambiguous, in which case
// the caller shows the page rasterized (M2a's renderer) instead. Pure functions over pdf.js data: no DOM, no pdf.js calls, so all
// of it is unit-tested.
//
// Coordinates are PDF user space (y goes UP). A page rotated by /Rotate, a picture that is rotated, mirrored or clipped, text that
// shares the picture's horizontal band (a column beside it, a caption over it, text wrapped around it), pictures side by side or
// on top of each other, a picture that runs off the page, a stream whose text is not in reading order, many pictures on one page:
// all of those are "ambiguous", never guessed at.

import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

export type Matrix = [number, number, number, number, number, number];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A picture painted on the page, with where it is and what is odd about it. */
export interface PaintedImage {
  /** Index in the operator list (for ordering and for finding its data again). */
  opIndex: number;
  /** pdf.js object id for an XObject image; null for an inline image (its data is in the operator's own arguments). */
  objId: string | null;
  inline: boolean;
  /** Bounding box of the unit square under the current transformation, in page user space. */
  box: Box;
  /** The matrix is a plain scale and translate with the picture upright (not rotated, skewed or mirrored). */
  upright: boolean;
  /** Painted through a clip that cuts it (a window onto it, a rounded corner, a circle). */
  clipped: boolean;
  /** One of the repeat/group paint operators: the same picture many times. */
  repeated: boolean;
}

export interface OpList {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `m` applied first, then `into` (the content stream's concatenation order). */
export function composeMatrix(m: Matrix, into: Matrix): Matrix {
  return [
    m[0] * into[0] + m[1] * into[2],
    m[0] * into[1] + m[1] * into[3],
    m[2] * into[0] + m[3] * into[2],
    m[2] * into[1] + m[3] * into[3],
    m[4] * into[0] + m[5] * into[2] + into[4],
    m[4] * into[1] + m[5] * into[3] + into[5],
  ];
}

export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Bounding box of the rectangle (x0,y0)-(x1,y1) under `m`. */
export function transformedBox(m: Matrix, x0: number, y0: number, x1: number, y1: number): Box {
  const corners = [applyMatrix(m, x0, y0), applyMatrix(m, x1, y0), applyMatrix(m, x1, y1), applyMatrix(m, x0, y1)];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** A scale and translate only (no rotation or skew), with both axes pointing the right way for an upright picture. */
export function isUpright(m: Matrix): boolean {
  const scale = Math.max(Math.abs(m[0]), Math.abs(m[3]), 1e-9);
  const off = Math.max(Math.abs(m[1]), Math.abs(m[2]));
  return off <= scale * 1e-3 && m[0] > 0 && m[3] > 0;
}

// What a clip does to the pictures painted under it. pdf.js emits `clip` / `eoClip`, then the constructPath that is the clip's
// path (its data is a flat array of draw codes and coordinates; the fourth argument is the path's own bounding box).
interface ClipRecord {
  box: Box;
  /** Not an axis-aligned rectangle: curves, or edges at an angle. */
  shaped: boolean;
}

// pdf.js's path encoding (DrawOPS): 0 moveTo(x y), 1 lineTo(x y), 2 curveTo(6), 3 quadraticCurveTo(4), 4 closePath.
/** No rotation or skew (mirroring is allowed). */
function axisAligned(m: Matrix): boolean {
  return Math.abs(m[1]) + Math.abs(m[2]) <= 1e-3 * (Math.abs(m[0]) + Math.abs(m[3]) + 1e-9);
}

function pathIsRectangular(data: ArrayLike<number>, m: Matrix): boolean {
  if (!axisAligned(m)) return false;
  let i = 0;
  let px = 0;
  let py = 0;
  while (i < data.length) {
    const code = data[i++];
    if (code === 4) continue;
    if (code === 0 || code === 1) {
      const x = data[i++];
      const y = data[i++];
      if (code === 1 && Math.abs(x - px) > 1e-3 && Math.abs(y - py) > 1e-3) return false; // a slanted edge
      px = x;
      py = y;
    } else return false; // a curve (or something this does not know)
  }
  return true;
}

function intersects(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

function contains(outer: Box, inner: Box, tolerance: number): boolean {
  return outer.x0 <= inner.x0 + tolerance && outer.y0 <= inner.y0 + tolerance && outer.x1 >= inner.x1 - tolerance && outer.y1 >= inner.y1 - tolerance;
}

interface GraphicsState {
  ctm: Matrix;
  clips: ClipRecord[];
}

/**
 * Walks a page's operator list once, keeping the transformation matrix and clip stacks (save / restore / transform, form
 * XObjects and transparency groups as nested states), and returns every picture painted with its box and flags.
 */
export function scanPageImages(opList: OpList): PaintedImage[] {
  const found: PaintedImage[] = [];
  let state: GraphicsState = { ctm: IDENTITY, clips: [] };
  const stack: GraphicsState[] = [];
  let pendingClip = false;
  const push = () => stack.push(state);
  const pop = () => {
    state = stack.pop() ?? { ctm: IDENTITY, clips: [] };
  };
  const addClipBox = (box: Box, shaped: boolean) => {
    state = { ctm: state.ctm, clips: [...state.clips, { box, shaped }] };
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i] as unknown;
    switch (fn) {
      case OPS.save:
        push();
        break;
      case OPS.restore:
        pop();
        break;
      case OPS.transform:
        state = { ctm: composeMatrix(args as Matrix, state.ctm), clips: state.clips };
        break;
      case OPS.paintFormXObjectBegin: {
        push();
        const [matrix, bbox] = args as [Matrix | null, number[] | null];
        const ctm = matrix ? composeMatrix(matrix, state.ctm) : state.ctm;
        state = { ctm, clips: state.clips };
        if (bbox && bbox.length === 4) addClipBox(transformedBox(ctm, bbox[0], bbox[1], bbox[2], bbox[3]), !axisAligned(ctm));
        break;
      }
      case OPS.paintFormXObjectEnd:
        pop();
        break;
      case OPS.beginGroup: {
        push();
        const group = (args as [{ matrix?: Matrix | null; bbox?: number[] | null }])[0];
        if (group?.matrix) state = { ctm: composeMatrix(group.matrix, state.ctm), clips: state.clips };
        if (group?.bbox && group.bbox.length === 4) addClipBox(transformedBox(state.ctm, group.bbox[0], group.bbox[1], group.bbox[2], group.bbox[3]), false);
        break;
      }
      case OPS.endGroup:
        pop();
        break;
      case OPS.clip:
      case OPS.eoClip:
        pendingClip = true;
        break;
      case OPS.constructPath: {
        if (!pendingClip) break;
        pendingClip = false;
        const a = args as [number, ArrayLike<number>[] | null, ArrayLike<number> | null];
        const data = a[1]?.[0];
        const minMax = a[2];
        if (!data || data.length === 0 || !minMax) break; // an empty path is no clip at all
        const box = transformedBox(state.ctm, minMax[0], minMax[1], minMax[2], minMax[3]);
        addClipBox(box, !pathIsRectangular(data, state.ctm));
        break;
      }
      case OPS.paintImageXObject:
      case OPS.paintImageXObjectRepeat:
      case OPS.paintInlineImageXObject:
      case OPS.paintInlineImageXObjectGroup: {
        const inline = fn === OPS.paintInlineImageXObject || fn === OPS.paintInlineImageXObjectGroup;
        const repeated = fn === OPS.paintImageXObjectRepeat || fn === OPS.paintInlineImageXObjectGroup;
        const objId = inline ? null : String((args as unknown[])[0]);
        const box = transformedBox(state.ctm, 0, 0, 1, 1);
        const w = box.x1 - box.x0;
        const h = box.y1 - box.y0;
        const tolerance = Math.max(1.5, 0.01 * Math.max(w, h));
        let clipped = false;
        for (const clip of state.clips) {
          if (clip.shaped ? intersects(clip.box, box) : !contains(clip.box, box, tolerance)) {
            // A shaped clip counts as soon as it touches the picture (a circle or rounded corners have the picture's own box as
            // their bounding box); a rectangular one only if it is smaller than the picture.
            clipped = true;
            break;
          }
        }
        found.push({ opIndex: i, objId, inline, box, upright: isUpright(state.ctm), clipped, repeated });
        break;
      }
      default:
        break;
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Deciding

/** Pictures with a side shorter than this (PDF points: 1/72 inch) are decoration - bullets, icons in a line of text, rules. */
export const MIN_FIGURE_POINTS = 32;
/** A picture covering this much of the page is a background or a scan under invisible text, not a figure. */
export const BACKGROUND_COVERAGE = 0.8;
/** More pictures than this on one page is a gallery or a sprite sheet: not placed. */
export const MAX_FIGURES_PER_PAGE = 6;

/** A picture on this many pages is decoration (a logo, a watermark, header or footer art), whatever its size. */
export const DECORATION_MIN_PAGES = 3;
/** ...and so is one on this share of the pages seen so far (two pages at least, so one repeat is not yet a pattern). */
export const DECORATION_SHARE = 0.3;
/** Fingerprints remembered at most (a few bytes each); a book with more distinct pictures than this stops learning new ones. */
export const MAX_FINGERPRINTS = 5000;

/**
 * Remembers, as small fingerprints only (never a bitmap), which pictures have turned up on which pages, and calls a picture that
 * keeps turning up decoration. Pages arrive lazily and in any order (the reader jumps), so it counts distinct pages and the answer
 * does not depend on the order; once a picture is decoration it stays so. A page loaded before the repeat is known (the first one
 * or two) may still have shown it.
 */
export class RepeatedImageTracker {
  private readonly pagesSeen = new Set<number>();
  private readonly pagesOf = new Map<string, Set<number>>();
  private readonly decoration = new Set<string>();

  /** Every text page that is examined counts towards "the pages seen so far", with or without pictures. */
  pageSeen(pageNumber: number): void {
    this.pagesSeen.add(pageNumber);
  }

  /** Records that `fingerprint` is on `pageNumber` and says whether it is decoration now. Asking again for the same page changes nothing. */
  note(fingerprint: string, pageNumber: number): boolean {
    if (this.decoration.has(fingerprint)) return true;
    let pages = this.pagesOf.get(fingerprint);
    if (!pages) {
      if (this.pagesOf.size >= MAX_FINGERPRINTS) return false;
      pages = new Set();
      this.pagesOf.set(fingerprint, pages);
    }
    pages.add(pageNumber);
    this.pagesSeen.add(pageNumber);
    const count = pages.size;
    if (count >= DECORATION_MIN_PAGES || (count >= 2 && count >= DECORATION_SHARE * this.pagesSeen.size)) {
      this.decoration.add(fingerprint);
      this.pagesOf.delete(fingerprint); // nothing more to remember about it
      return true;
    }
    return false;
  }
}

/** Could this picture be a figure (not decoration by size, not a background)? Only those are worth fingerprinting. */
export function isCandidateFigure(image: PaintedImage, page: PageGeometry): boolean {
  const w = image.box.x1 - image.box.x0;
  const h = image.box.y1 - image.box.y0;
  if (w < MIN_FIGURE_POINTS || h < MIN_FIGURE_POINTS) return false;
  const inside = Math.max(0, Math.min(image.box.x1, page.width) - Math.max(image.box.x0, 0)) * Math.max(0, Math.min(image.box.y1, page.height) - Math.max(image.box.y0, 0));
  return !(page.width * page.height > 0 && inside / (page.width * page.height) >= BACKGROUND_COVERAGE);
}

export interface TextBox {
  str: string;
  x0: number;
  x1: number;
  /** Bottom and top of the line, in user space (y up). */
  y0: number;
  y1: number;
}

export interface BlockExtent {
  /** Top and bottom of the lines of this reflowed block. */
  top: number;
  bottom: number;
}

export interface PageGeometry {
  width: number;
  height: number;
  rotate: number;
}

export interface PlacedFigure {
  image: PaintedImage;
  /** The figure goes before block number `before` (0 = before the first block, blocks.length = after the last). */
  before: number;
  /** Its width as a share of the width of the page's text column, for the reflowed figure. */
  widthShare: number;
}

export type PagePlan =
  /** No qualifying picture: the page is exactly what it was before M2b. */
  | { kind: 'none'; dropped: number }
  | { kind: 'place'; figures: PlacedFigure[]; dropped: number }
  /** Ambiguous: show the page rasterized. `reason` says why (for tests and the findings report). */
  | { kind: 'fallback'; reason: FallbackReason; dropped: number };

export type FallbackReason =
  | 'rotated-page'
  | 'rotated-or-mirrored-image'
  | 'clipped-image'
  | 'repeated-image'
  | 'too-many-images'
  | 'off-page'
  | 'overlapping-images'
  | 'images-side-by-side'
  | 'text-beside-image'
  | 'text-in-image'
  | 'multi-column-text'
  | 'text-out-of-order'
  | 'paragraph-around-image';

const TOLERANCE = 2;

const width = (b: Box) => b.x1 - b.x0;
const height = (b: Box) => b.y1 - b.y0;

/** A gap inside a line wider than this share of the page is a gutter between columns (a printed gutter is 3-6% of the page), not a space. */
const COLUMN_GAP_SHARE = 0.03;

/** Does the page's text run in more than one column? A line that has a wide gap inside it, on three or more lines. */
export function hasColumns(text: readonly TextBox[], pageWidth: number): boolean {
  const lines = new Map<number, TextBox[]>();
  for (const t of text) {
    if (t.str.trim().length === 0) continue;
    const key = Math.round(((t.y0 + t.y1) / 2) / 3);
    const list = lines.get(key) ?? [];
    list.push(t);
    lines.set(key, list);
  }
  let split = 0;
  for (const list of lines.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.x0 - b.x0);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].x0 - sorted[i - 1].x1 > pageWidth * COLUMN_GAP_SHARE) {
        split++;
        break;
      }
    }
  }
  return split >= 3;
}

/**
 * Decides what to do with the pictures of one text page. `blocks` are the extents of the reflowed blocks (in the order they will
 * be shown), `text` the extracted text lines, `images` everything painted.
 */
export function planPageImages(images: readonly PaintedImage[], text: readonly TextBox[], blocks: readonly BlockExtent[], page: PageGeometry): PagePlan {
  const pageArea = page.width * page.height;
  let dropped = 0;
  const figures: PaintedImage[] = [];
  for (const image of images) {
    const w = width(image.box);
    const h = height(image.box);
    if (w < MIN_FIGURE_POINTS || h < MIN_FIGURE_POINTS) {
      dropped++; // decoration
      continue;
    }
    // Cover test on the part inside the page (a scan is often a little larger than the page).
    const inside = Math.max(0, Math.min(image.box.x1, page.width) - Math.max(image.box.x0, 0)) * Math.max(0, Math.min(image.box.y1, page.height) - Math.max(image.box.y0, 0));
    if (pageArea > 0 && inside / pageArea >= BACKGROUND_COVERAGE) {
      dropped++; // a background, or a scan behind invisible text
      continue;
    }
    figures.push(image);
  }
  if (figures.length === 0) return { kind: 'none', dropped };

  const fallback = (reason: FallbackReason): PagePlan => ({ kind: 'fallback', reason, dropped });
  if (page.rotate % 360 !== 0) return fallback('rotated-page');
  if (figures.length > MAX_FIGURES_PER_PAGE) return fallback('too-many-images');
  if (figures.some((f) => f.repeated)) return fallback('repeated-image');
  if (figures.some((f) => !f.upright)) return fallback('rotated-or-mirrored-image');
  if (figures.some((f) => f.clipped)) return fallback('clipped-image');
  const slack = 0.02;
  if (figures.some((f) => f.box.x0 < -page.width * slack || f.box.y0 < -page.height * slack || f.box.x1 > page.width * (1 + slack) || f.box.y1 > page.height * (1 + slack))) return fallback('off-page');

  // Pictures against each other: on top of one another, or in a row.
  for (let i = 0; i < figures.length; i++) {
    for (let j = i + 1; j < figures.length; j++) {
      const a = figures[i].box;
      const b = figures[j].box;
      if (intersects(a, b)) return fallback('overlapping-images');
      const shared = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (shared > TOLERANCE) return fallback('images-side-by-side');
    }
  }

  // Text against pictures: nothing may share a picture's horizontal band, which rules out text over it, a column beside it and a
  // wrap around it, and leaves only text above and below, which is what a flow of blocks can say.
  const lines = text.filter((t) => t.str.trim().length > 0);
  for (const f of figures) {
    const top = f.box.y1 - TOLERANCE;
    const bottom = f.box.y0 + TOLERANCE;
    for (const t of lines) {
      if (t.y0 < top && t.y1 > bottom) {
        const overlapsX = t.x0 < f.box.x1 && t.x1 > f.box.x0;
        return fallback(overlapsX ? 'text-in-image' : 'text-beside-image');
      }
    }
  }
  if (hasColumns(lines, page.width)) return fallback('multi-column-text');

  // Reading order: the blocks must run top to bottom, or "between the paragraphs" means nothing.
  for (let i = 1; i < blocks.length; i++) {
    if (blocks[i].top > blocks[i - 1].top + TOLERANCE * 2) return fallback('text-out-of-order');
  }
  for (const f of figures) {
    for (const b of blocks) {
      if (b.top > f.box.y1 + TOLERANCE && b.bottom < f.box.y0 - TOLERANCE) return fallback('paragraph-around-image');
    }
  }

  // Placement: a figure goes after every block that is wholly above it.
  const minX = lines.length > 0 ? Math.min(...lines.map((t) => t.x0)) : 0;
  const maxX = lines.length > 0 ? Math.max(...lines.map((t) => t.x1)) : page.width;
  const column = Math.max(1, maxX - minX, page.width * 0.3);
  const placed: PlacedFigure[] = figures
    .slice()
    .sort((a, b) => b.box.y1 - a.box.y1)
    .map((image) => {
      let before = 0;
      for (let i = 0; i < blocks.length; i++) if (blocks[i].bottom >= image.box.y1 - TOLERANCE) before = i + 1;
      return { image, before, widthShare: Math.max(0.1, Math.min(1, width(image.box) / column)) };
    });
  return { kind: 'place', figures: placed, dropped };
}

/** The numbers of the figures of a plan that sit before each block, as HTML snippets joined by the caller: figures by `before`. */
export function figuresBefore(plan: Extract<PagePlan, { kind: 'place' }>, blockIndex: number): PlacedFigure[] {
  return plan.figures.filter((f) => f.before === blockIndex);
}
