// A last line of defence: an error nobody caught (a stray promise rejection, a failure in a callback, an uncaught exception) used to vanish silently.
// Now it shows a small, dismissible notice in plain words, so a failure is never invisible. It never replaces the screen (the app keeps working);
// a render error that takes a whole screen down is the AppErrorBoundary's job.

const NOTICE_ATTRIBUTE = 'data-vach-error-notice';

/** Things that are not failures: a load the user cancelled, a page the reader no longer needs, the browser's own layout-loop chatter. */
export function isIgnorable(reason: unknown): boolean {
  const name = (reason as { name?: unknown } | null)?.name;
  const message = String((reason as { message?: unknown } | null)?.message ?? reason ?? '');
  return name === 'AbortError' || name === 'PageCancelledError' || /ResizeObserver loop/i.test(message) || /^Script error\.?$/.test(message);
}

/** One plain sentence for the notice; never a stack, never more than a short line of the error's own words. */
export function describeFailure(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : '';
  const line = message.replace(/\s+/g, ' ').trim().slice(0, 140);
  return line ? `Something went wrong: ${line}` : 'Something went wrong.';
}

export function showErrorNotice(text: string, doc: Document = document): HTMLElement | null {
  const body = doc.body;
  if (!body) return null;
  let notice = body.querySelector<HTMLElement>(`[${NOTICE_ATTRIBUTE}]`);
  if (!notice) {
    notice = doc.createElement('div');
    notice.setAttribute(NOTICE_ATTRIBUTE, '');
    notice.setAttribute('role', 'alert');
    notice.style.cssText =
      'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:2147483000;display:flex;gap:12px;align-items:center;justify-content:space-between;' +
      'padding:10px 14px;border-radius:10px;background:#3b1d1d;color:#fff;font:14px/1.35 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.4)';
    const message = doc.createElement('span');
    const close = doc.createElement('button');
    close.type = 'button';
    close.textContent = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss this message');
    close.style.cssText = 'flex:none;border:1px solid rgba(255,255,255,.5);background:transparent;color:#fff;border-radius:8px;padding:6px 10px;font:inherit';
    close.addEventListener('click', () => notice?.remove());
    notice.append(message, close);
    body.appendChild(notice);
  }
  (notice.firstElementChild as HTMLElement).textContent = text;
  return notice;
}

/** Installs the global handlers once. Returns a function that removes them (tests). */
export function installErrorGuard(target: Window = window): () => void {
  const onError = (event: ErrorEvent) => {
    if (isIgnorable(event.error ?? event.message)) return;
    console.error('[errorGuard] uncaught error', event.error ?? event.message);
    showErrorNotice(describeFailure(event.error ?? event.message), target.document);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (isIgnorable(event.reason)) return;
    console.error('[errorGuard] unhandled promise rejection', event.reason);
    showErrorNotice(describeFailure(event.reason), target.document);
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}
