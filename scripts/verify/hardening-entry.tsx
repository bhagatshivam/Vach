// Runs INSIDE headless Chromium (bundled by hardening-chromium.mjs): the measure harness (window.mm / window.frame: the REAL reader and library)
// plus the sanitizer, so hostile markup can be timed in the real HTML parser. Test tooling only.
import './measure-entry';
import { sanitizeChapterHtml } from '../../src/lib/epub';

(globalThis as unknown as { h: unknown }).h = {
  async sanitize(html: string) {
    const t0 = performance.now();
    const out = await sanitizeChapterHtml(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${html}</body></html>`, '', async () => null, () => ({ url: 'blob:x' }));
    return { ms: Math.round(performance.now() - t0), length: out.length };
  },
};
