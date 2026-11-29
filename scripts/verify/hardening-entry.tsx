// Runs INSIDE headless Chromium (bundled by hardening-chromium.mjs): the measure harness (window.mm / window.frame: the REAL reader and library)
// plus the sanitizer, so hostile markup can be timed in the real HTML parser. Test tooling only.
import './measure-entry';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import AppErrorBoundary from '../../src/AppErrorBoundary';
import { installErrorGuard } from '../../src/lib/errorGuard';

// What src/main.tsx does: an error nobody caught shows a notice.
installErrorGuard();

// A screen that throws while rendering when the test says so, inside the real app boundary.
function Bomb() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const on = () => setArmed(true);
    window.addEventListener('vach-test-crash', on);
    return () => window.removeEventListener('vach-test-crash', on);
  }, []);
  if (armed) throw new Error('render exploded');
  return <p id="bomb-ok">the library is showing</p>;
}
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
