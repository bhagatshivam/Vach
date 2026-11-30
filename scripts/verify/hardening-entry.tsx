// Runs INSIDE headless Chromium (bundled by hardening-chromium.mjs): the measure harness (window.mm / window.frame: the REAL reader and library)
// plus the sanitizer, so hostile markup can be timed in the real HTML parser. Test tooling only.
import './measure-entry';
import { createRoot } from 'react-dom/client';
import AppErrorBoundary from '../../src/AppErrorBoundary';
import Bomb from './Bomb';
import { installErrorGuard } from '../../src/lib/errorGuard';

// What src/main.tsx does: an error nobody caught shows a notice.
installErrorGuard();

import { sanitizeChapterHtml } from '../../src/lib/epub';

(globalThis as unknown as { h: unknown }).h = {
  mountBomb() {
    document.body.innerHTML = '<div id="guard-root"></div>';
    createRoot(document.getElementById('guard-root')!).render(<AppErrorBoundary><Bomb /></AppErrorBoundary>);
  },
  async sanitize(html: string) {
    const t0 = performance.now();
    const out = await sanitizeChapterHtml(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${html}</body></html>`, '', async () => null, () => ({ url: 'blob:x' }));
    return { ms: Math.round(performance.now() - t0), length: out.length };
  },
};
