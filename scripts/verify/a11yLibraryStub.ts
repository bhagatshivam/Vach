// Stands in for src/lib/libraryFolder.ts in the accessibility check: a library with books, one source and one
// source that lost its permission (so the warning banner with its Remove button is on screen).
import type { LibraryFile } from '../../src/lib/libraryFolder';

const files: LibraryFile[] = ['The Long Road.epub', 'Notes on Water.pdf', 'Field Guide.epub', 'Meeting Notes.docx'].map((name) => ({ name, uri: `content://x/${name}`, path: name, size: 1000 }));

export async function scanAllSources() {
  const books = (window as unknown as { __libraryMode?: string }).__libraryMode === 'books';
  return {
    sources: books ? [{ source: { type: 'folder' as const, uri: 'content://x' }, displayName: 'Books' }] : [],
    files: books ? files : [],
    failedSources: books ? [{ source: { type: 'folder' as const, uri: 'content://gone' }, displayName: 'Old folder', reason: 'permission-revoked' as const }] : [],
  };
}
export async function addFolderSource() {}
export async function addFileSources() {
  return null;
}
export async function removeSource() {}
export async function getFileSize(): Promise<number> {
  throw new Error('not available in the accessibility check');
}
export async function readChunkBase64(): Promise<never> {
  throw new Error('not available in the accessibility check');
}
