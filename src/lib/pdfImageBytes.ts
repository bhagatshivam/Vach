// M2b spike, the part that needs a DOM: getting a decoded picture out of pdf.js and encoding it as a PNG or JPEG that the book's
// ImageStore can register (header sniffing, downscaling to the screen, blob: URLs, the lightbox's full-detail re-read) like any
// EPUB picture. Checked in headless Chromium (scripts/verify/pdf-m2b-chromium.mjs); jsdom has no canvas.

import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface ImageBytes {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg';
  /** Pixel size of the encoded picture. */
  width: number;
  height: number;
}

/** The lightbox's own cap on the longest side (imageProcessor LIGHTBOX_MAX_SIDE_PX): nothing bigger is ever needed. */
export const MAX_ENCODED_SIDE = 4096;
/** Small or transparent pictures are kept lossless; larger opaque ones are JPEG. */
const PNG_PIXEL_LIMIT = 262_144;
const JPEG_QUALITY = 0.86;
const OBJECT_TIMEOUT_MS = 5000;

interface PdfImageObject {
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  data?: Uint8Array | Uint8ClampedArray;
  /** 1 = 1 bit grayscale (a set bit is white), 2 = RGB 24 bit, 3 = RGBA 32 bit. */
  kind?: number;
}

/** A page's image object by id, once pdf.js has decoded it (null if it never arrives). */
export function getImageObject(page: PDFPageProxy, objId: string): Promise<PdfImageObject | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), OBJECT_TIMEOUT_MS);
    try {
      const store = objId.startsWith('g_') ? page.commonObjs : page.objs;
      store.get(objId, (obj: unknown) => {
        clearTimeout(timer);
        resolve(obj && typeof obj === 'object' ? (obj as PdfImageObject) : null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

function toCanvas(obj: PdfImageObject): HTMLCanvasElement | null {
  const { width, height } = obj;
  if (!(width > 0) || !(height > 0)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) return null;
  if (obj.bitmap) {
    ctx.drawImage(obj.bitmap, 0, 0);
    return canvas;
  }
  const src = obj.data;
  if (!src) return null;
  const pixels = ctx.createImageData(width, height);
  const out = pixels.data;
  if (obj.kind === 3 && src.length >= width * height * 4) {
    out.set(src.subarray(0, width * height * 4));
  } else if (obj.kind === 2 && src.length >= width * height * 3) {
    for (let i = 0, j = 0; i < width * height; i++, j += 4) {
      out[j] = src[i * 3];
      out[j + 1] = src[i * 3 + 1];
      out[j + 2] = src[i * 3 + 2];
      out[j + 3] = 255;
    }
  } else if (obj.kind === 1) {
    const rowBytes = (width + 7) >> 3;
    if (src.length < rowBytes * height) return null;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const white = (src[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
        const j = (y * width + x) * 4;
        out[j] = out[j + 1] = out[j + 2] = white ? 255 : 0;
        out[j + 3] = 255;
      }
    }
  } else return null;
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 32;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(canvas, 0, 0, 32, 32);
  const d = ctx.getImageData(0, 0, 32, 32).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

function toBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

/**
 * Encodes a pdf.js image object, scaled down so its longest side is at most `maxSide`. Null if it cannot be turned into a
 * picture (an unknown pixel format, a canvas that cannot be made): the caller then shows the page rasterized instead.
 */
export async function encodeImageObject(obj: unknown, maxSide = MAX_ENCODED_SIDE): Promise<ImageBytes | null> {
  const source = obj as PdfImageObject | null;
  if (!source) return null;
  let canvas = toCanvas(source);
  if (!canvas) return null;
  const longest = Math.max(canvas.width, canvas.height);
  if (longest > maxSide) {
    const scale = maxSide / longest;
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(canvas.width * scale));
    small.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = small.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, small.width, small.height);
    canvas.width = 0;
    canvas = small;
  }
  const png = canvas.width * canvas.height <= PNG_PIXEL_LIMIT || hasTransparency(canvas);
  const blob = await toBlob(canvas, png ? 'image/png' : 'image/jpeg', png ? undefined : JPEG_QUALITY);
  const result = blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), mime: (png ? 'image/png' : 'image/jpeg') as ImageBytes['mime'], width: canvas.width, height: canvas.height } : null;
  canvas.width = 0; // free the pixels now rather than whenever the canvas is collected
  return result;
}

function fnv(hash: number, byte: number): number {
  return Math.imul(hash ^ byte, 16777619) >>> 0;
}

/**
 * A small fingerprint of a picture for recognizing the same one on another page: its pixel size and a hash of at most ~300 sampled
 * bytes (a 8x8 thumbnail for a decoded bitmap). Nothing is kept of the picture itself. Null if the object cannot be read.
 */
export function imageFingerprint(obj: unknown): string | null {
  const source = obj as PdfImageObject | null;
  if (!source || !(source.width > 0) || !(source.height > 0)) return null;
  let hash = 2166136261;
  if (source.bitmap) {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 8;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source.bitmap, 0, 0, 8, 8);
    for (const byte of ctx.getImageData(0, 0, 8, 8).data) hash = fnv(hash, byte >> 3); // coarse, so a re-encode of the same picture still matches
  } else if (source.data) {
    const data = source.data;
    const step = Math.max(1, Math.floor(data.length / 256));
    for (let i = 0; i < Math.min(32, data.length); i++) hash = fnv(hash, data[i] >> 3);
    for (let i = 0; i < data.length; i += step) hash = fnv(hash, data[i] >> 3);
  } else return null;
  return `${source.width}x${source.height}:${hash.toString(16)}`;
}
