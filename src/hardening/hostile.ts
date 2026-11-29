// Builders for hostile inputs used by the break tests (src/hardening/*.test.ts). Test tooling only; nothing here ships.
import JSZip from 'jszip';

const CONTAINER = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';

export interface EpubParts {
  /** chapter file name -> markup (the body is wrapped in a minimal XHTML shell unless it already starts with <?xml or <html) */
  chapters?: Record<string, string>;
  /** override pieces */
  container?: string | null;
  opf?: string | null;
  nav?: string | null;
  ncx?: string | null;
  /** the spine, as hrefs (default: every chapter in order) */
  spine?: string[];
  extra?: Record<string, string | Uint8Array>;
  title?: string;
}

export const shell = (body: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body>${body}</body></html>`;

export function opfFor(chapters: string[], spine: string[], opts: { nav?: boolean; ncx?: boolean; title?: string } = {}): string {
  const items = chapters.map((c, i) => `<item id="c${i}" href="${c}" media-type="application/xhtml+xml"/>`);
  if (opts.nav !== false) items.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  if (opts.ncx) items.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  const refs = spine.map((href) => `<itemref idref="c${chapters.indexOf(href)}"/>`);
  return `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:x</dc:identifier><dc:title>${opts.title ?? 'Hostile'}</dc:title></metadata><manifest>${items.join('')}</manifest><spine${opts.ncx ? ' toc="ncx"' : ''}>${refs.join('')}</spine></package>`;
}

export function navFor(entries: Array<[string, string]>): string {
  return `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>n</title></head><body><nav epub:type="toc"><ol>${entries.map(([h, t]) => `<li><a href="${h}">${t}</a></li>`).join('')}</ol></nav></body></html>`;
}

export async function epubZip(parts: EpubParts = {}): Promise<JSZip> {
  const chapters = parts.chapters ?? { 'c0.xhtml': '<p>Hello</p>' };
  const names = Object.keys(chapters);
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  if (parts.container !== null) zip.file('META-INF/container.xml', parts.container ?? CONTAINER);
  if (parts.opf !== null) zip.file('OEBPS/content.opf', parts.opf ?? opfFor(names, parts.spine ?? names, { title: parts.title }));
  if (parts.nav !== null) zip.file('OEBPS/nav.xhtml', parts.nav ?? navFor(names.map((n, i) => [n, `Chapter ${i + 1}`])));
  if (parts.ncx) zip.file('OEBPS/toc.ncx', parts.ncx);
  for (const [name, markup] of Object.entries(chapters)) zip.file(`OEBPS/${name}`, /^\s*(<\?xml|<html)/i.test(markup) ? markup : shell(markup));
  for (const [name, data] of Object.entries(parts.extra ?? {})) zip.file(name, data);
  return zip;
}

export async function epubBytes(parts: EpubParts = {}): Promise<Uint8Array> {
  return (await epubZip(parts)).generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Result of one attempt: finished, threw, or ran past the time allowed. */
export interface Attempt {
  name: string;
  outcome: 'ok' | 'threw' | 'timeout';
  ms: number;
  message?: string;
  value?: unknown;
}

export async function attempt<T>(name: string, run: () => Promise<T>, ms = 20000): Promise<Attempt & { result?: T }> {
  const started = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('__timeout__')), ms);
      }),
    ]);
    return { name, outcome: 'ok', ms: Math.round(performance.now() - started), result };
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return { name, outcome: message.includes('__timeout__') ? 'timeout' : 'threw', ms: Math.round(performance.now() - started), message: message.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

/** A raw ZIP writer for archives JSZip will not make: any method, flags, sizes and names, written exactly as given. */
export interface RawEntry {
  name: string;
  data: Uint8Array;
  method?: number;
  flags?: number;
  /** declared sizes (default: real) */
  declaredUncompressed?: number;
  crc?: number;
}
const u16 = (n: number) => [n & 255, (n >> 8) & 255];
const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
export function rawZip(entries: RawEntry[], options: { corruptCentralSignature?: boolean; commentLength?: number } = {}): Uint8Array {
  const out: number[] = [];
  const central: number[] = [];
  const enc = new TextEncoder();
  for (const e of entries) {
    const name = enc.encode(e.name);
    const offset = out.length;
    const method = e.method ?? 0;
    const flags = e.flags ?? 0x0800;
    const declared = e.declaredUncompressed ?? e.data.length;
    out.push(...u32(0x04034b50), ...u16(20), ...u16(flags), ...u16(method), ...u16(0), ...u16(0), ...u32(e.crc ?? 0), ...u32(e.data.length), ...u32(declared), ...u16(name.length), ...u16(0), ...name, ...e.data);
    central.push(...u32(options.corruptCentralSignature ? 0xdeadbeef : 0x02014b50), ...u16(20), ...u16(20), ...u16(flags), ...u16(method), ...u16(0), ...u16(0), ...u32(e.crc ?? 0), ...u32(e.data.length), ...u32(declared), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name);
  }
  const cdOffset = out.length;
  out.push(...central);
  out.push(...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(central.length), ...u32(cdOffset), ...u16(options.commentLength ?? 0));
  return Uint8Array.from(out);
}
