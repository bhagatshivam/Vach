import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AppErrorBoundary from '../AppErrorBoundary';
import { describeFailure, installErrorGuard, isIgnorable } from '../lib/errorGuard';

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-vach-error-notice]').forEach((n) => n.remove());
  vi.restoreAllMocks();
});

function Bomb({ armed }: { armed: { value: boolean } }) {
  if (armed.value) throw new Error('render exploded');
  return <p>the library</p>;
}

describe('AppErrorBoundary: a render error anywhere is a plain message and a way back, not a white screen', () => {
  it('shows the message and restarts the app from the button', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const armed = { value: true };
    render(
      <AppErrorBoundary>
        <Bomb armed={armed} />
      </AppErrorBoundary>,
    );
    expect(screen.getByText('Something went wrong.')).toBeTruthy();
    armed.value = false; // what failed is gone (as after a restart)
    fireEvent.click(screen.getByRole('button', { name: 'Back to library' }));
    expect(screen.getByText('the library')).toBeTruthy();
  });

  it('renders its children untouched when nothing fails', () => {
    render(
      <AppErrorBoundary>
        <p>fine</p>
      </AppErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeTruthy();
  });
});

describe('the global error guard: an error nobody caught is shown in words, never silent', () => {
  it('shows a notice for an unhandled rejection and for an uncaught error, and it can be dismissed', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const remove = installErrorGuard();
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('the folder is gone'), promise: Promise.resolve() }));
    const notice = document.querySelector('[data-vach-error-notice]')!;
    expect(notice.textContent).toContain('Something went wrong: the folder is gone');
    expect(notice.getAttribute('role')).toBe('alert');
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('second failure'), message: 'second failure' }));
    expect(document.querySelectorAll('[data-vach-error-notice]')).toHaveLength(1); // one notice, updated
    expect(document.querySelector('[data-vach-error-notice]')!.textContent).toContain('second failure');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss this message' }));
    expect(document.querySelector('[data-vach-error-notice]')).toBeNull();
    remove();
  });

  it('stays quiet for a cancelled load, a dropped page and the browser\'s own layout chatter', () => {
    const remove = installErrorGuard();
    const abort = Object.assign(new Error('Opening was cancelled'), { name: 'AbortError' });
    const dropped = Object.assign(new Error('Page 3 was not needed any more'), { name: 'PageCancelledError' });
    for (const reason of [abort, dropped, new Error('ResizeObserver loop completed with undelivered notifications.')]) {
      window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason, promise: Promise.resolve() }));
    }
    expect(document.querySelector('[data-vach-error-notice]')).toBeNull();
    expect(isIgnorable(abort)).toBe(true);
    remove();
  });

  it('never puts a stack or a huge message on screen', () => {
    expect(describeFailure(new Error('x'.repeat(5000))).length).toBeLessThan(200);
    expect(describeFailure(undefined)).toBe('Something went wrong.');
    expect(describeFailure({ weird: true })).toBe('Something went wrong.');
  });
});
