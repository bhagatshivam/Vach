// Runs INSIDE headless Chromium (bundled by a11y-chromium.mjs): the real screens and CSS, with the native file layer
// stubbed, plus the measuring helpers the accessibility check calls (tap-target sizes, text contrast, text scaling).
import { createRoot, type Root } from 'react-dom/client';
import { createRef } from 'react';
import '../../src/index.css';
import '../../src/App.css';
import '../../src/frame.css';
import LibraryScreen from '../../src/screens/LibraryScreen';
import ReaderScreen from '../../src/screens/ReaderScreen';
import { resetSystemThemeForTests } from '../../src/lib/systemTheme';
import { savePosition } from '../../src/lib/readingPosition';

// The About screen is absent in a checkout of an older commit (used to measure the "before" state): then it is skipped.
const aboutModules = import.meta.glob('../../src/screens/AboutScreen.tsx', { eager: true }) as Record<string, { default: (props: { onBack: () => void }) => JSX.Element }>;
const About = Object.values(aboutModules)[0]?.default ?? null;

let root: Root | null = null;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const click = (el: Element | null | undefined) => (el as HTMLElement | null)?.click();
const byText = (sel: string, re: RegExp) => Array.from(document.querySelectorAll<HTMLElement>(sel)).find((e) => re.test(e.textContent ?? '') || re.test(e.getAttribute('aria-label') ?? ''));

type RGBA = [number, number, number, number];
function parseColor(value: string): RGBA {
  const m = /rgba?\(([^)]+)\)/.exec(value);
  if (!m) return [0, 0, 0, 0];
  const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return [p[0], p[1], p[2], p[3] ?? 1];
}
const over = (top: RGBA, under: [number, number, number]): [number, number, number] => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])) as [number, number, number];
function luminance([r, g, b]: [number, number, number]) {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}
const ratio = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** The colour behind an element: its ancestors' background layers composited, on the page background. */
function backdropOf(el: Element): [number, number, number] {
  const layers: RGBA[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const bg = parseColor(getComputedStyle(node).backgroundColor);
    if (bg[3] > 0) layers.push(bg);
    if (bg[3] === 1) break;
  }
  let base: [number, number, number] = [255, 255, 255];
  for (const layer of layers.reverse()) base = over(layer, base);
  return base;
}
const opacityChain = (el: Element) => {
  let o = 1;
  for (let node: Element | null = el; node; node = node.parentElement) o *= Number(getComputedStyle(node).opacity);
  return o;
};

const api = {
  hasAbout: () => About !== null,

  async show(screen: 'library-books' | 'library-empty' | 'about' | 'reader', settings: object, insets: { top: number; bottom: number; left: number; right: number } | null, fileName = 'sample.epub') {
    root?.unmount();
    document.body.innerHTML = '<div id="root"></div>';
    document.documentElement.removeAttribute('style');
    document.body.removeAttribute('style');
    resetSystemThemeForTests();
    window.scrollTo(0, 0);
    localStorage.clear();
    localStorage.setItem('CapacitorStorage.reader_settings', JSON.stringify(settings));
    if (insets) {
      const s = document.documentElement.style;
      s.setProperty('--safe-area-inset-top', `${insets.top}px`);
      s.setProperty('--safe-area-inset-bottom', `${insets.bottom}px`);
      s.setProperty('--safe-area-inset-left', `${insets.left}px`);
      s.setProperty('--safe-area-inset-right', `${insets.right}px`);
    }
    (window as unknown as { __libraryMode: string }).__libraryMode = screen === 'library-books' ? 'books' : 'empty';
    root = createRoot(document.getElementById('root')!);
    if (screen === 'reader') {
      await savePosition({ name: fileName, size: 1 }, { chapterIndex: 0, blockIndex: 1, blockFraction: 0 }, 0.1);
      root.render(<ReaderScreen file={{ name: fileName, uri: `content://x/${fileName}`, path: fileName, size: 1 }} onBack={() => {}} />);
      for (let i = 0; i < 200 && !document.querySelector('.reader-content:not(.pre-reveal) .chapter'); i++) await sleep(50);
    } else if (screen === 'about') {
      if (!About) return false;
      root.render(<About onBack={() => {}} />);
      await sleep(100);
    } else {
      if (screen === 'library-books') await savePosition({ name: 'The Long Road.epub', size: 1000 }, { chapterIndex: 2, blockIndex: 1, blockFraction: 0.2 }, 0.4);
      const ref = createRef<(() => void) | null>() as { current: (() => void) | null };
      root.render(<LibraryScreen onOpenBook={() => {}} onOpenAbout={() => {}} sheetCloseRef={ref} />);
      for (let i = 0; i < 200 && !document.querySelector(screen === 'library-empty' ? '.empty-state' : '.book-row'); i++) await sleep(50);
    }
    await sleep(300);
    return true;
  },

  async openSheet() {
    click(document.querySelector('button[aria-label="Sources and settings"]'));
    await sleep(150);
    return Boolean(document.querySelector('.sheet'));
  },
  async openReaderSettings() {
    click(document.querySelector('.reader-header .icon-button:last-child'));
    await sleep(200);
    return Boolean(document.querySelector('.reader-settings'));
  },
  async openToc() {
    click(document.querySelector('button[aria-label="Contents"]'));
    for (let i = 0; i < 60 && !document.querySelector('.toc-panel'); i++) await sleep(50);
    await sleep(450);
    return Boolean(document.querySelector('.toc-panel'));
  },
  async openSearch() {
    for (let i = 0; i < 100 && !document.querySelector('button[aria-label="Search in this book"]'); i++) await sleep(50);
    click(document.querySelector('button[aria-label="Search in this book"]'));
    for (let i = 0; i < 60 && !document.querySelector('.search-sheet'); i++) await sleep(50);
    await sleep(300);
    return Boolean(document.querySelector('.search-sheet'));
  },
  async expandAbout() {
    click(byText('.about-btn', /components/));
    await sleep(100);
    click(byText('.about-btn', /full licence texts/));
    for (let i = 0; i < 60 && !document.querySelector('.licence-text'); i++) await sleep(50);
    await sleep(100);
    return Boolean(document.querySelector('.licence-text'));
  },

  /** Text-only scaling, like Android's font-size setting does in a web view: every font size times `factor`, boxes untouched. */
  scaleText(factor: number) {
    const els = Array.from(document.querySelectorAll<HTMLElement>('body *'));
    const sizes = els.map((el) => parseFloat(getComputedStyle(el).fontSize));
    els.forEach((el, i) => el.style.setProperty('font-size', `${sizes[i] * factor}px`, 'important'));
  },

  /** Interactive controls in the app's own chrome smaller than 48 x 48 CSS px (1 CSS px = 1 dp here). */
  smallTargets(minimum = 48) {
    const selector = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [tabindex]:not([tabindex="-1"])';
    const out: { what: string; w: number; h: number }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      if (el.closest('.reader-content') || el.closest('.lightbox')) continue; // the book's own content
      if (el.matches('pre')) continue; // a scrollable text region, not a control
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (rect.width === 0 || rect.height === 0 || style.visibility === 'hidden' || style.display === 'none') continue;
      if (rect.width + 0.5 < minimum || rect.height + 0.5 < minimum) {
        out.push({ what: `${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 28)}"`, w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    }
    return out;
  },

  /** Text whose contrast against what is behind it is below WCAG AA (4.5, or 3 for large text). */
  lowContrast() {
    const out: { what: string; ratio: number; size: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !(n.textContent ?? '').trim()) continue;
      seen.add(el);
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || style.visibility === 'hidden' || style.display === 'none' || (el as HTMLButtonElement).disabled) continue;
      if (el.closest('svg') || el.closest('.glyph')) continue; // .glyph: a decorative emoji, not text to read
      const fg = parseColor(style.color);
      const backdrop = backdropOf(el);
      const effective = over([fg[0], fg[1], fg[2], fg[3] * opacityChain(el)], backdrop);
      const size = parseFloat(style.fontSize);
      const bold = Number(style.fontWeight) >= 700;
      const large = size >= 24 || (size >= 18.66 && bold);
      const r = ratio(effective, backdrop);
      if (r < (large ? 3 : 4.5)) out.push({ what: `${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]} "${(n.textContent ?? '').trim().slice(0, 24)}"`, ratio: Math.round(r * 100) / 100, size });
    }
    for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[placeholder]'))) {
      const ph = getComputedStyle(input, '::placeholder');
      const fg = parseColor(ph.color);
      const r = ratio(over([fg[0], fg[1], fg[2], fg[3] * Number(ph.opacity) * opacityChain(input)], backdropOf(input)), backdropOf(input));
      if (r < 4.5) out.push({ what: `placeholder "${input.placeholder}"`, ratio: Math.round(r * 100) / 100, size: parseFloat(getComputedStyle(input).fontSize) });
    }
    return out;
  },

  /** Horizontal overflow of the page, and controls pushed off the screen's edges. */
  overflow() {
    const off = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input')).filter((el) => {
      if (el.closest('.reader-content')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
    });
    // Which element reaches furthest right (a hint for the cause when the page scrolls sideways).
    let widest = '';
    let max = 0;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
      if (el.closest('.reader-content')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > max) {
        max = r.right;
        widest = `${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]} right=${Math.round(r.right)}`;
      }
    }
    return { page: document.documentElement.scrollWidth - window.innerWidth, offscreen: off.map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 24)), widest };
  },

  /** Where the first control sits relative to the inset it must clear (status bar at the top, a cutout at the side). */
  clearance() {
    const first = document.querySelector<HTMLElement>('.library-column button, .library-column a, .reader-header button');
    const r = first?.getBoundingClientRect();
    return r ? { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(window.innerWidth - r.right) } : null;
  },
};

(window as unknown as { a11y: typeof api }).a11y = api;
