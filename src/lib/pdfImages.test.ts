import { describe, expect, it } from 'vitest';
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  applyMatrix,
  composeMatrix,
  hasColumns,
  isUpright,
  MAX_FIGURES_PER_PAGE,
  planPageImages,
  RepeatedImageTracker,
  scanPageImages,
  transformedBox,
  type Matrix,
  type PaintedImage,
  type TextBox,
} from './pdfImages';

// The geometry and the decisions of M2b (pictures on text pages), on hand-made operator lists and boxes. What pdf.js really emits for
// real files is checked against the generated fixtures (pdf.m2bFixtures.test.ts and scripts/verify/pdf-m2b-chromium.mjs).

type Op = [number, unknown?];
const ops = (list: Op[]) => ({ fnArray: list.map((o) => o[0]), argsArray: list.map((o) => o[1] ?? null) });
const DRAW_RECT = (x0: number, y0: number, x1: number, y1: number) => [0, x0, y0, 1, x1, y0, 1, x1, y1, 1, x0, y1, 4];
const clipRect = (x0: number, y0: number, x1: number, y1: number): Op[] => [[OPS.clip], [OPS.constructPath, [OPS.endPath, [DRAW_RECT(x0, y0, x1, y1)], [x0, y0, x1, y1]]]];
const clipCircle = (cx: number, cy: number, r: number): Op[] => [[OPS.clip], [OPS.constructPath, [OPS.endPath, [[0, cx, cy + r, 2, cx + r, cy + r, cx + r, cy + r, cx + r, cy, 4]], [cx - r, cy - r, cx + r, cy + r]]]];
const paint = (objId = 'img_p0_1'): Op => [OPS.paintImageXObject, [objId, 100, 100]];
const at = (x: number, y: number, w: number, h: number): Op => [OPS.transform, [w, 0, 0, h, x, y]];

describe('matrix math', () => {
  it('composes in content-stream order: the matrix applied first goes first', () => {
    const translate: Matrix = [1, 0, 0, 1, 10, 20];
    const scale: Matrix = [2, 0, 0, 3, 0, 0];
    // translate then scale: (0,0) -> (10,20) -> (20,60)
    expect(applyMatrix(composeMatrix(translate, scale), 0, 0)).toEqual([20, 60]);
    expect(applyMatrix(composeMatrix(scale, translate), 0, 0)).toEqual([10, 20]);
  });

  it('bounds the unit square under a matrix, rotation included', () => {
    expect(transformedBox([300, 0, 0, 180, 40, 100], 0, 0, 1, 1)).toEqual({ x0: 40, y0: 100, x1: 340, y1: 280 });
    const quarterTurn = transformedBox([0, 100, -200, 0, 300, 50], 0, 0, 1, 1);
    expect(quarterTurn).toEqual({ x0: 100, y0: 50, x1: 300, y1: 150 });
  });

  it('calls a picture upright only for a plain scale and translate, not rotated, skewed or mirrored', () => {
    expect(isUpright([300, 0, 0, 180, 0, 0])).toBe(true);
    expect(isUpright([0, 100, -200, 0, 0, 0])).toBe(false); // rotated
    expect(isUpright([300, 0, 90, 180, 0, 0])).toBe(false); // skewed
    expect(isUpright([-300, 0, 0, 180, 0, 0])).toBe(false); // mirrored across x
    expect(isUpright([300, 0, 0, -180, 0, 0])).toBe(false); // upside down
  });
});

describe('scanPageImages: boxes from the operator list', () => {
  it('finds a picture painted inside nested saves, with the translation of each level', () => {
    const found = scanPageImages(ops([[OPS.save], [OPS.transform, [1, 0, 0, 1, 50, 100]], [OPS.save], at(10, 20, 300, 180), paint(), [OPS.restore], [OPS.restore]]));
    expect(found).toHaveLength(1);
    expect(found[0].box).toEqual({ x0: 60, y0: 120, x1: 360, y1: 300 });
    expect(found[0]).toMatchObject({ objId: 'img_p0_1', inline: false, upright: true, clipped: false, repeated: false });
  });

  it('restores the matrix: a picture after a restore is not moved by the transform inside it', () => {
    const found = scanPageImages(ops([[OPS.save], [OPS.transform, [1, 0, 0, 1, 500, 500]], [OPS.restore], at(0, 0, 100, 100), paint('a')]));
    expect(found[0].box.x0).toBe(0);
  });

  it('handles the flipped page matrix Chromium writes (a negative y scale twice is upright)', () => {
    const found = scanPageImages(ops([[OPS.transform, [0.24, 0, 0, -0.24, 0, 841.92]], [OPS.save], [OPS.transform, [937.5, 0, 0, -625, 771.88, 1559.38]], paint(), [OPS.restore]]));
    expect(found[0].upright).toBe(true);
    expect(found[0].box.x1 - found[0].box.x0).toBeCloseTo(225, 1);
    expect(found[0].box.y1 - found[0].box.y0).toBeCloseTo(150, 1);
  });

  it('puts a picture inside a form XObject through the form matrix', () => {
    const found = scanPageImages(ops([[OPS.paintFormXObjectBegin, [[1, 0, 0, 1, 100, 200], [0, 0, 400, 400]]], at(0, 0, 50, 60), paint(), [OPS.paintFormXObjectEnd]]));
    expect(found[0].box).toEqual({ x0: 100, y0: 200, x1: 150, y1: 260 });
    expect(found[0].clipped).toBe(false);
  });

  it('takes an inline image from the operator itself, with no object id', () => {
    const found = scanPageImages(ops([at(0, 0, 100, 80), [OPS.paintInlineImageXObject, [{ width: 10, height: 8 }]]]));
    expect(found[0]).toMatchObject({ objId: null, inline: true });
  });

  it('flags repeated paint operators', () => {
    const found = scanPageImages(ops([[OPS.paintImageXObjectRepeat, ['img', 10, 10, [0, 0, 20, 0]]]]));
    expect(found[0].repeated).toBe(true);
  });

  it('is not bothered by a clip that is the whole page, which Chromium writes around everything', () => {
    const found = scanPageImages(ops([[OPS.save], ...clipRect(0, 0, 600, 850), [OPS.save], at(100, 100, 300, 200), paint(), [OPS.restore], [OPS.restore]]));
    expect(found[0].clipped).toBe(false);
  });

  it('flags a rectangular clip smaller than the picture, and a shaped clip that touches it', () => {
    const cropped = scanPageImages(ops([[OPS.save], ...clipRect(100, 100, 250, 250), at(80, 80, 300, 300), paint(), [OPS.restore]]));
    expect(cropped[0].clipped).toBe(true);
    const round = scanPageImages(ops([[OPS.save], ...clipCircle(200, 200, 100), at(100, 100, 200, 200), paint(), [OPS.restore]]));
    expect(round[0].clipped).toBe(true);
  });

  it('forgets a clip when its save is restored, and ignores an empty path that is not a clip', () => {
    const after = scanPageImages(ops([[OPS.save], ...clipRect(0, 0, 10, 10), [OPS.restore], at(100, 100, 300, 200), paint()]));
    expect(after[0].clipped).toBe(false);
    const stray = scanPageImages(ops([[OPS.constructPath, [OPS.endPath, [], null]], at(100, 100, 300, 200), paint()]));
    expect(stray[0].clipped).toBe(false);
  });

  it('flags a rotated picture as not upright', () => {
    const found = scanPageImages(ops([[OPS.transform, [0, 180, -300, 0, 400, 100]], paint()]));
    expect(found[0].upright).toBe(false);
  });
});

// ---- decisions ---------------------------------------------------------------------------------------------------------------------------

const PAGE = { width: 595, height: 842, rotate: 0 };
const image = (x0: number, y0: number, x1: number, y1: number, extra: Partial<PaintedImage> = {}): PaintedImage => ({ opIndex: 0, objId: 'i', inline: false, box: { x0, y0, x1, y1 }, upright: true, clipped: false, repeated: false, ...extra });
const line = (str: string, x0: number, x1: number, top: number): TextBox => ({ str, x0, x1, y0: top - 14, y1: top });
const textColumn = (tops: number[], x0 = 70, x1 = 525): TextBox[] => tops.map((t) => line('word', x0, x1, t));
const blockAt = (top: number, lines = 3) => ({ top, bottom: top - 14 * lines });

describe('planPageImages: which pictures count', () => {
  it('has nothing to do for a page with no picture, and drops decoration smaller than ~32 points', () => {
    expect(planPageImages([], textColumn([700]), [blockAt(700)], PAGE).kind).toBe('none');
    const icon = planPageImages([image(100, 500, 112, 512)], textColumn([700]), [blockAt(700)], PAGE);
    expect(icon).toEqual({ kind: 'none', dropped: 1 });
    // one side is enough to make it a rule or a banner of a line's height, not a figure
    expect(planPageImages([image(70, 500, 525, 520)], textColumn([700]), [blockAt(700)], PAGE).kind).toBe('none');
  });

  it('drops a full-page background or a scan behind invisible text, and keeps the page as text', () => {
    expect(planPageImages([image(0, 0, 595, 842)], textColumn([700]), [blockAt(700)], PAGE)).toEqual({ kind: 'none', dropped: 1 });
    // a scan a little larger than the page
    expect(planPageImages([image(-5, -5, 600, 850)], textColumn([700]), [blockAt(700)], PAGE).kind).toBe('none');
  });

  it('keeps a large but not page-sized picture as a figure', () => {
    const plan = planPageImages([image(70, 300, 525, 640)], [...textColumn([760, 740]), ...textColumn([280, 260])], [blockAt(760, 2), blockAt(280, 2)], PAGE);
    expect(plan.kind).toBe('place');
  });
});

describe('planPageImages: interleaving', () => {
  const text = [...textColumn([760, 746, 732]), ...textColumn([420, 406]), ...textColumn([250, 236])];
  const blocks = [blockAt(760, 3), blockAt(420, 2), blockAt(250, 2)];

  it('puts a figure between the blocks that are above it and below it', () => {
    const plan = planPageImages([image(150, 500, 450, 680)], text, blocks, PAGE);
    expect(plan.kind).toBe('place');
    if (plan.kind === 'place') expect(plan.figures.map((f) => f.before)).toEqual([1]);
  });

  it('puts a figure at the top before the first block, and at the bottom after the last', () => {
    const top = planPageImages([image(150, 770, 450, 830)], [...textColumn([740]), ...textColumn([400])], [blockAt(740, 1), blockAt(400, 1)], PAGE);
    expect(top.kind === 'place' && top.figures[0].before).toBe(0);
    const bottom = planPageImages([image(150, 60, 450, 200)], [...textColumn([740]), ...textColumn([400])], [blockAt(740, 1), blockAt(400, 1)], PAGE);
    expect(bottom.kind === 'place' && bottom.figures[0].before).toBe(2);
  });

  it('orders two figures top to bottom whatever order they were painted in', () => {
    const plan = planPageImages([image(150, 100, 450, 220, { opIndex: 1 }), image(150, 500, 450, 680, { opIndex: 2 })], text, blocks, PAGE);
    expect(plan.kind === 'place' && plan.figures.map((f) => [f.image.opIndex, f.before])).toEqual([[2, 1], [1, 3]]);
  });

  it('gives the figure its share of the text column, never below 10% or above 100%', () => {
    const plan = planPageImages([image(70, 500, 297, 680)], text, blocks, PAGE);
    expect(plan.kind === 'place' && plan.figures[0].widthShare).toBeCloseTo(0.5, 1);
  });
});

describe('planPageImages: when it is not sure it says so', () => {
  const text = [...textColumn([760, 746]), ...textColumn([250, 236])];
  const blocks = [blockAt(760, 2), blockAt(250, 2)];
  const reasonOf = (images: PaintedImage[], t = text, b = blocks, page = PAGE) => {
    const plan = planPageImages(images, t, b, page);
    return plan.kind === 'fallback' ? plan.reason : plan.kind;
  };
  const figure = image(150, 400, 450, 600);

  it.each([
    ['a rotated page', () => reasonOf([figure], text, blocks, { ...PAGE, rotate: 90 }), 'rotated-page'],
    ['a rotated or mirrored picture', () => reasonOf([image(150, 400, 450, 600, { upright: false })]), 'rotated-or-mirrored-image'],
    ['a clipped picture', () => reasonOf([image(150, 400, 450, 600, { clipped: true })]), 'clipped-image'],
    ['a repeated picture', () => reasonOf([image(150, 400, 450, 600, { repeated: true })]), 'repeated-image'],
    ['a picture that runs off the page', () => reasonOf([image(150, 400, 800, 600)]), 'off-page'],
    ['text beside the picture (a wrap, a column)', () => reasonOf([figure], [...text, line('beside', 460, 540, 500)]), 'text-beside-image'],
    ['text over the picture', () => reasonOf([figure], [...text, line('label', 200, 300, 500)]), 'text-in-image'],
    ['two pictures in a row', () => reasonOf([image(70, 400, 280, 600), image(300, 420, 520, 600)]), 'images-side-by-side'],
    ['two pictures on top of each other', () => reasonOf([image(150, 400, 450, 600), image(200, 450, 480, 650)]), 'overlapping-images'],
    ['a paragraph that runs above and below the picture', () => reasonOf([figure], text, [{ top: 760, bottom: 236 }]), 'paragraph-around-image'],
    ['text that is not in reading order', () => reasonOf([figure], text, [blockAt(250, 2), blockAt(760, 2)]), 'text-out-of-order'],
  ])('%s', (_name, run, expected) => {
    expect(run()).toBe(expected);
  });

  it('gives up on a gallery of pictures', () => {
    const many = Array.from({ length: MAX_FIGURES_PER_PAGE + 1 }, (_, i) => image(70, 100 + i * 60, 120, 150 + i * 60));
    expect(planPageImages(many, [], [], PAGE)).toMatchObject({ kind: 'fallback', reason: 'too-many-images' });
  });

  it('gives up when the page has two columns, even when the picture itself is clear of the text', () => {
    const columns: TextBox[] = [];
    for (const top of [760, 746, 732, 718]) columns.push(line('left', 60, 280, top), line('right', 315, 535, top));
    expect(hasColumns(columns, 595)).toBe(true);
    expect(planPageImages([image(150, 300, 450, 500)], columns, [blockAt(760, 4)], PAGE)).toMatchObject({ kind: 'fallback', reason: 'multi-column-text' });
  });

  it('does not call ordinary text columns, with only word spaces inside the lines', () => {
    expect(hasColumns([line('a', 70, 200, 700), line('b', 205, 525, 700), line('c', 70, 525, 686)], 595)).toBe(false);
  });
});

describe('RepeatedImageTracker', () => {
  it('calls a picture decoration once it is on three pages, however big the book is', () => {
    const t = new RepeatedImageTracker();
    for (let p = 1; p <= 100; p++) t.pageSeen(p);
    expect(t.note('logo', 1)).toBe(false);
    expect(t.note('logo', 2)).toBe(false); // 2 of 100 pages
    expect(t.note('logo', 3)).toBe(true);
    expect(t.note('logo', 4)).toBe(true);
  });

  it('calls a picture on 30% of the pages seen so far decoration, from its second page', () => {
    const t = new RepeatedImageTracker();
    for (let p = 1; p <= 6; p++) t.pageSeen(p);
    expect(t.note('mark', 1)).toBe(false);
    expect(t.note('mark', 2)).toBe(true); // 2 of 6 pages = 33%
  });

  it('does not take one repeat for a pattern in a long book, and keeps unique pictures apart', () => {
    const t = new RepeatedImageTracker();
    for (let p = 1; p <= 50; p++) t.pageSeen(p);
    expect(t.note('a', 5)).toBe(false);
    expect(t.note('a', 6)).toBe(false); // 2 of 50
    expect(t.note('b', 5)).toBe(false);
  });

  it('does not depend on the order the pages arrive in, and counts a page once however often it is loaded', () => {
    const forward = new RepeatedImageTracker();
    const jumbled = new RepeatedImageTracker();
    for (let p = 1; p <= 40; p++) {
      forward.pageSeen(p);
      jumbled.pageSeen(41 - p);
    }
    expect([1, 2, 3].map((p) => forward.note('x', p))).toEqual([false, false, true]);
    expect([30, 4, 4, 4, 17].map((p) => jumbled.note('x', p))).toEqual([false, false, false, false, true]);
  });

  it('stays decoration once it is, and stops learning new pictures at its cap rather than growing without bound', () => {
    const t = new RepeatedImageTracker();
    t.pageSeen(1);
    t.note('d', 1);
    t.note('d', 2);
    expect(t.note('d', 3)).toBe(true);
    for (let i = 0; i < 6000; i++) t.note(`unique-${i}`, i % 7);
    expect(t.note('d', 9)).toBe(true);
    expect(t.note('unique-5999', 1)).toBe(false);
  });
});

