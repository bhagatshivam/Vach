import { registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const LOG_TAG = '[libraryFolder]';

export interface LibraryFile {
  name: string;
  uri: string;
  path: string;
  size: number;
}

export type LibrarySource = { type: 'folder'; uri: string } | { type: 'file'; uri: string };

export interface SourceInfo {
  source: LibrarySource;
  displayName: string;
}

export interface FailedSourceInfo {
  source: LibrarySource;
  /** Best-effort label derived from the URI itself - the real display name
   *  normally comes from the scan that just failed, so there's nothing else
   *  to show it. */
  displayName: string;
  reason: 'permission-revoked' | 'scan-failed';
}

export interface LibraryScanResult {
  sources: SourceInfo[];
  files: LibraryFile[];
  failedSources: FailedSourceInfo[];
}

/**
 * Best-effort, offline, no-native-call label for a source that failed to
 * scan - a SAF URI's last path segment, decoded, e.g.
 * "content://.../tree/primary%3ABooks" -> "Books". Never throws; falls back
 * to the raw URI if it doesn't look like a normal SAF URI.
 */
function deriveFallbackName(uri: string): string {
  try {
    const decoded = decodeURIComponent(uri);
    const lastSegment = decoded
      .split(/[:/]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .pop();
    return lastSegment || uri;
  } catch {
    return uri;
  }
}

interface LibraryFolderPlugin {
  pickFolder(): Promise<{ uri: string }>;
  /** `skipped`: picked files the system would not let the app keep access to; `unsupported`: picked files that are not .pdf, .epub or .docx. */
  pickFiles(): Promise<{ uris: string[]; skipped?: number; unsupported?: number }>;
  scanFolder(options: { uri: string }): Promise<{ name: string; files: LibraryFile[] }>;
  statFile(options: { uri: string }): Promise<{ file: LibraryFile }>;
  getSize(options: { uri: string }): Promise<{ size: number }>;
  readChunk(options: { uri: string; offset: number; length: number }): Promise<{ base64: string; length: number }>;
  hasPersistedPermission(options: { uri: string }): Promise<{ granted: boolean }>;
}

const LibraryFolder = registerPlugin<LibraryFolderPlugin>('LibraryFolder');

const SOURCES_KEY = 'library_sources';
const LEGACY_FOLDER_URI_KEY = 'library_folder_uri';

/**
 * One-time, silent migration from the Phase 1 single-folder model to the
 * multi-source list. Only does anything on an install that still has the
 * legacy key and no sources list yet; deletes the legacy key afterwards so
 * it never runs again.
 */
async function migrateLegacyFolder(): Promise<void> {
  const { value: existingSources } = await Preferences.get({ key: SOURCES_KEY });
  if (existingSources) return;

  const { value: legacyUri } = await Preferences.get({ key: LEGACY_FOLDER_URI_KEY });
  if (!legacyUri) return;

  console.log(LOG_TAG, 'migrateLegacyFolder: migrating legacy folder uri into sources list');
  const sources: LibrarySource[] = [{ type: 'folder', uri: legacyUri }];
  await Preferences.set({ key: SOURCES_KEY, value: JSON.stringify(sources) });
  await Preferences.remove({ key: LEGACY_FOLDER_URI_KEY });
}

function isValidSource(value: unknown): value is LibrarySource {
  if (!value || typeof value !== 'object') return false;
  const v = value as { type?: unknown; uri?: unknown };
  return (v.type === 'folder' || v.type === 'file') && typeof v.uri === 'string' && v.uri.length > 0;
}

async function getSources(): Promise<LibrarySource[]> {
  await migrateLegacyFolder();
  const { value } = await Preferences.get({ key: SOURCES_KEY });
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) {
      console.warn(LOG_TAG, 'getSources: stored sources is not an array, resetting');
      return [];
    }
    // Drop individually malformed entries rather than discarding the whole
    // list - a single bad entry (wrong shape, missing uri, a stray null)
    // shouldn't wipe out every other legitimately-saved source.
    const valid = parsed.filter(isValidSource);
    if (valid.length !== parsed.length) {
      console.warn(LOG_TAG, 'getSources: dropped', parsed.length - valid.length, 'malformed source entry/entries');
    }
    return valid;
  } catch (err) {
    console.warn(LOG_TAG, 'getSources: failed to parse stored sources, resetting', err);
    return [];
  }
}

/**
 * Changes to the list of sources are read-modify-write on one stored value; two in flight at once (a double tap on Add, a pick while a
 * remove runs) overwrote each other. They now run one after another.
 */
let sourceChanges: Promise<unknown> = Promise.resolve();
function serialized<T>(change: () => Promise<T>): Promise<T> {
  const run = sourceChanges.then(change, change);
  sourceChanges = run.catch(() => {});
  return run;
}

async function saveSources(sources: LibrarySource[]): Promise<void> {
  await Preferences.set({ key: SOURCES_KEY, value: JSON.stringify(sources) });
}

export async function addFolderSource(): Promise<void> {
  console.log(LOG_TAG, 'addFolderSource: invoking native pickFolder()');
  const { uri } = await LibraryFolder.pickFolder();
  console.log(LOG_TAG, 'addFolderSource: picked uri =', uri);

  await serialized(async () => {
    const sources = await getSources();
    if (sources.some((s) => s.uri === uri)) {
      console.log(LOG_TAG, 'addFolderSource: uri already a source, skipping');
      return;
    }
    await saveSources([...sources, { type: 'folder', uri }]);
  });
}

/** What to tell the user about picked files that were not added (none when everything was), in one sentence. */
export function describeSkippedPicks(skipped: number | undefined, unsupported: number | undefined): string | null {
  const parts: string[] = [];
  if (unsupported && unsupported > 0) parts.push(`${unsupported} file${unsupported === 1 ? ' is' : 's are'} not a .pdf, .epub or .docx`);
  if (skipped && skipped > 0) parts.push(`the phone would not keep access to ${skipped} file${skipped === 1 ? '' : 's'}`);
  if (parts.length === 0) return null;
  const sentence = parts.join(', and ');
  return `Not added: ${sentence}.`;
}

/** Returns a sentence about picks that could not be added, or null. */
export async function addFileSources(): Promise<string | null> {
  console.log(LOG_TAG, 'addFileSources: invoking native pickFiles()');
  const { uris, skipped, unsupported } = await LibraryFolder.pickFiles();
  console.log(LOG_TAG, 'addFileSources: picked', uris.length, 'file(s)');
  const problem = describeSkippedPicks(skipped, unsupported);
  if (uris.length === 0) return problem;

  await serialized(async () => {
    const sources = await getSources();
    const existing = new Set(sources.map((s) => s.uri));
    // The same file picked twice in one go is one source.
    const additions: LibrarySource[] = Array.from(new Set(uris))
      .filter((uri) => !existing.has(uri))
      .map((uri) => ({ type: 'file', uri }) as const);

    if (additions.length === 0) {
      console.log(LOG_TAG, 'addFileSources: all picked uris already sources, skipping');
      return;
    }
    await saveSources([...sources, ...additions]);
  });
  return problem;
}

export async function removeSource(uri: string): Promise<void> {
  console.log(LOG_TAG, 'removeSource:', uri);
  await serialized(async () => {
    const sources = await getSources();
    await saveSources(sources.filter((s) => s.uri !== uri));
  });
}

/**
 * Scans every persisted source in parallel. A source whose permission grant
 * was revoked outside the app (Settings > Apps), or that otherwise fails to
 * scan, is kept in the persisted list - it's reported back via
 * failedSources instead of being silently dropped, so the UI can show the
 * user which source needs attention and let them remove it deliberately
 * (one tap) rather than having it vanish on its own. One bad source still
 * never affects any other source's scan or the files that did resolve.
 * Files from every surviving source are merged and de-duplicated by uri
 * (covers a file that's both added directly and reachable via an added
 * folder).
 */
export async function scanAllSources(): Promise<LibraryScanResult> {
  const sources = await getSources();
  console.log(LOG_TAG, 'scanAllSources: scanning', sources.length, 'source(s)');

  const scanned = await Promise.all(
    sources.map(async (source) => {
      try {
        const { granted } = await LibraryFolder.hasPersistedPermission({ uri: source.uri });
        if (!granted) {
          console.warn(LOG_TAG, 'scanAllSources: permission revoked for', source.uri);
          return { ok: false as const, source, reason: 'permission-revoked' as const };
        }

        if (source.type === 'folder') {
          const { name, files } = await LibraryFolder.scanFolder({ uri: source.uri });
          return { ok: true as const, source, displayName: name, files };
        }

        const { file } = await LibraryFolder.statFile({ uri: source.uri });
        return { ok: true as const, source, displayName: file.name, files: [file] };
      } catch (err) {
        console.warn(LOG_TAG, 'scanAllSources: failed to scan source', source.uri, err);
        return { ok: false as const, source, reason: 'scan-failed' as const };
      }
    }),
  );

  const valid = scanned.filter((entry) => entry.ok) as Extract<(typeof scanned)[number], { ok: true }>[];
  const failed = scanned.filter((entry) => !entry.ok) as Extract<(typeof scanned)[number], { ok: false }>[];

  const fileMap = new Map<string, LibraryFile>();
  for (const entry of valid) {
    for (const file of entry.files) {
      fileMap.set(file.uri, file);
    }
  }

  return {
    sources: valid.map(({ source, displayName }) => ({ source, displayName })),
    files: Array.from(fileMap.values()),
    failedSources: failed.map(({ source, reason }) => ({
      source,
      displayName: deriveFallbackName(source.uri),
      reason,
    })),
  };
}

/**
 * Raw bridge calls for the chunked byte path. Kept here (next to the plugin
 * registration) and deliberately thin: all validation, decoding and
 * assembly lives in fileBridge.ts, which takes these two as an injectable
 * transport so it can be tested without a Capacitor runtime.
 */
export async function getFileSize(uri: string): Promise<number> {
  const { size } = await LibraryFolder.getSize({ uri });
  return size;
}

export async function readChunkBase64(
  uri: string,
  offset: number,
  length: number,
): Promise<{ base64: string; length: number }> {
  return LibraryFolder.readChunk({ uri, offset, length });
}
