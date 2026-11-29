// Stands in for src/lib/libraryFolder.ts in the hardening check: a library of window.__libraryFiles (any number, any names), optionally
// slow (window.__scanDelayMs) or failing (window.__scanFails). No native plugin.
import type { LibraryFile } from '../../src/lib/libraryFolder';

const w = window as unknown as { __libraryFiles?: LibraryFile[]; __scanDelayMs?: number; __scanFails?: boolean };

export async function scanAllSources() {
  if (w.__scanDelayMs) await new Promise((resolve) => setTimeout(resolve, w.__scanDelayMs));
  if (w.__scanFails) throw new Error('the folder is gone');
  const files = w.__libraryFiles ?? [];
  return { sources: files.length ? [{ source: { type: 'folder' as const, uri: 'content://x' }, displayName: 'Books' }] : [], files, failedSources: [] };
}
export async function addFolderSource() {}
export async function addFileSources() {}
export async function removeSource() {}
export async function getFileSize(): Promise<number> {
  throw new Error('not available');
}
export async function readChunkBase64(): Promise<never> {
  throw new Error('not available');
}
