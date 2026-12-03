# Vach (वाच)

An offline Android reader for **EPUB**, **PDF** and **Word (.docx)** files. You point it at a folder (or a few files) on your phone and it reads them with a calm, reflowed page, remembers where you stopped, and never needs the internet. It does not even have the permission to use it.

*"Vach" is the Marathi imperative of वाचणे, "to read": the name means "Read."*

**Status.** Working Android app, built and tested continuously in CI. A Google Play release is **in preparation, not live**: the store paperwork, signing and build pipeline are ready (see [docs/play/](docs/play/)), publishing is pending. The only published build today is a sideloaded APK on [GitHub Releases](https://github.com/bhagatshivam/Vach/releases) (v1.9.0), which **predates most of the features below**; the next release (v1.10.0) will include them. This README describes the current `main` branch.

**Licence.** Copyright (c) 2026 Shivam Bhagat. **All rights reserved. Not open source**: you may not copy, change, share or publish this code without written permission. Third-party libraries keep their own licences (see [Third-party licences](#third-party-licences)).

---

## Features

| | |
| --- | --- |
| **Formats** | EPUB (lazy: a 98 MB EPUB opens by reading only its index), PDF (text reflowed page by page), Word `.docx` (converted on a Web Worker). Not supported: password-protected PDFs, the old `.doc`, MOBI. |
| **Library** | Add a whole folder (subfolders included) or individual files through Android's system picker. Read-only access that survives restarts. "Continue reading", per-book progress, search by title, sort by recently read or A-Z. |
| **In-book search** | Searches the whole book, results appear while the index is still being built ("Indexed N%"), previous/next with the match highlighted in the page. Latin accent/case folding, Devanagari normalisation, NBSP/soft-hyphen handling. The index lives in memory only. |
| **Contents** | A Contents drawer from the book's own navigation (EPUB nav/NCX, PDF outline, Word headings) with the current entry marked and weighted progress; far jumps work in very long books. |
| **Themes and fonts** | Sepia, night, beige and a custom colour pair; five typefaces (Serif, Sans, Literata, Merriweather, Atkinson Hyperlegible, the last three bundled), size 14-28 px, line spacing 1.2-2.2. The status and navigation bars follow the theme. Devanagari font stacks are set for every typeface. |
| **Images and tables** | Pictures are sized before they appear (no layout jump), downscaled in the background, and open in a full-screen viewer with pinch, double-tap zoom and pan. Wide tables are measured and shown normally, compact, or as cards; "Expand grid" shows the full table. |
| **PDF pictures on text pages** | Embedded pictures on text pages are placed between the right paragraphs, using each picture's position on the page. When the position is ambiguous the page keeps its text (nothing is guessed). Logos and watermarks that repeat across pages are ignored. Scanned (picture-only) pages are shown as page images. |
| **Resilience** | A saved reading position per book that survives font, theme and rotation changes; an error screen with a way back instead of a white screen; friendly messages for damaged, encrypted or oversized files. |
| **About** | Version, the offline/collects-nothing statement, privacy summary, third-party licences with full texts, all available offline. |

## Privacy and offline design

- **No network permission.** `android.permission.INTERNET` is absent from the app's manifest, and **every CI build checks the merged manifest of the built APK**: the build fails if any permission appears. The page's Content-Security-Policy allows only same-origin resources (plus the `blob:` and `data:` images the app creates itself); cleartext traffic is forbidden.
- **No account, ads, analytics, tracking or crash reporter.** There is no SDK that talks to a server.
- **Only what you choose.** Books are read through Android's document picker with read-only, persistable grants; the app never writes to your files.
- **Everything stays on the phone**: reading positions, settings and the list of chosen folders live in the app's private storage. Android backup and device transfer are switched off, so none of it goes to Google Drive or a new phone.
- Details and the Play Console answers: [docs/play/privacy-policy.md](docs/play/privacy-policy.md) and [docs/play/data-safety.md](docs/play/data-safety.md).

## Tech stack

| Layer | What |
| --- | --- |
| App shell | [Capacitor](https://capacitorjs.com) 8 (Android WebView), two small Kotlin plugins |
| UI | React 19, TypeScript 6, Vite 8, plain CSS |
| EPUB / Word / PDF | JSZip (plus a ranged ZIP reader for large files), mammoth (Word), pdf.js 6 (in its worker) |
| Safety | DOMPurify sanitizer on all book markup, strict CSP |
| Fonts | Bundled woff2 subsets of Literata, Merriweather and Atkinson Hyperlegible |
| Tests | Vitest + jsdom, headless-Chromium harnesses driven by Playwright, oxlint, `tsc -b` |
| Build / CI | Gradle 8.14, Android Gradle Plugin 8.13, R8, GitHub Actions |

Target SDK 36, compile SDK 36, minimum SDK 24 (Android 7.0). Application id `com.vach.reader`.

## Architecture

```
src/
  screens/     LibraryScreen, ReaderScreen, AboutScreen
  components/  TocDrawer, SearchSheet, ImageLightbox, ChapterList
  lib/
    libraryFolder.ts, fileBridge.ts    JS side of the native file plugin; chunked and ranged reads
    epub.ts, epubFile.ts, zipReader.ts  lazy EPUB: index first, a chapter is decompressed and sanitized on demand
    docx*.ts                            Word -> chapters on a Web Worker (mammoth)
    pdf.ts, pdfPages.ts, pdfBook.ts     PDF as a book of pages, extracted lazily, most urgent first
    pdfImages.ts                        pictures on text pages (CTM/clip walk over the operator list)
    mountWindow.ts, chapterWindow.ts    bounded window of mounted chapters (see below)
    readerAnchor.ts, readingPosition.ts positions that survive layout changes
    search*.ts, toc*.ts                 in-book search; contents model
    tableAdapter.ts, image*.ts          table modes; image store, downscale, viewer maths
    markupGuard.ts, errorGuard.ts       hostile-markup guard; global error notice
android/app/src/main/java/com/vach/reader/
  LibraryFolderPlugin.kt   folder/file picking (SAF), scan, ranged reads, permission checks
  SystemThemePlugin.kt     window and system-bar colours
scripts/verify/            real-Chromium checks; scripts/release/, .github/  release tooling and CI
```

The core idea is that **a long book must cost the same to read as a short one**:

- Only a window of chapters near the reader is mounted (EPUB chapters, Word sections, PDF pages); the rest is unmounted, with its pictures released. This exists because Chromium paints nothing past about 8.4 million pixels of scroll offset: before it, a 10.7M px book painted blank on 17 of 72 screens.
- PDF text is extracted per page, on demand, and never read ahead.
- Reading positions are block anchors (chapter, block, fraction), not pixel offsets, so they survive font and rotation changes. Old positions from v1.9.0 still restore (tested against fixtures written by that release).

## Measured results

All from `docs/`, produced by scripts in this repository. **These are desktop headless Chromium with the CPU throttled 4x and a faked file layer, not a phone**: read the before/after ratios, not the absolute times.

- **Bounded mounting** ([docs/phase1-measure.md](docs/phase1-measure.md)): the 10.7M px EPUB went from 150 chapters / 2,565 DOM nodes / 10.74M px mounted to 1 / 33 / 0.07M px; blank screens in a full traverse 17 of 72 to 0 of 72; fling worst frame 550 to 17 ms.
- **Lazy PDF** ([docs/phase1b-measure.md](docs/phase1b-measure.md)): 1,000 text pages 1,000 to 4 pages mounted, 6,015 to 40 DOM nodes, a far Contents jump 13 s to 95 ms, reopening at a saved page 4.6 s to 0.34 s. 3,000 and 4,500 pages: a fling from first to last page and back, 0 blank screens.
- **Search**: a 3.6M-character EPUB indexed in 2.2 s of work (+3.9 MB heap); a 1,000-page PDF in 5.2 s; scrolling stays smooth while indexing (p95 frame gap 17 ms).
- **PDF pictures** ([docs/phase3b-m2b-findings.md](docs/phase3b-m2b-findings.md)): 83 generated fixture pages (three PDF generators, including a textbook-like one), 267 checks, 0 wrong placements; 38 of the 39 pages where placing was possible were placed correctly, the ambiguous ones stay as text.
- **Hardening** ([docs/hardening-findings.md](docs/hardening-findings.md)): 18 findings from deliberately hostile input, 16 fixed, 2 left on purpose with reasons. Examples: 100,000 nested spans 27 s to 12 ms; a 100,000-level-deep chapter opening in 0.6 s instead of 134 s; a 50,000-file library rendering in 1.4 s instead of 56 s; a Word file that unpacks to gigabytes is refused instead of exhausting memory; a failed storage read no longer silently disables saving positions.
- **Accessibility** (same file, addendum): measured in Chromium on the real screens in four themes at 360 dp, 320 dp and 780 x 360, and at 200% text. 120 findings (controls under 48 dp, text below 4.5:1 contrast, the gear button falling off a 320 dp screen, unlabelled controls) were fixed; the check now passes.
- **Size**: the minified release-test APK is about 2.7 MB, the debug APK about 5.9 MB.
- **Tests**: about 1,300 Vitest tests and the Chromium harnesses in `scripts/verify/` (about 1,800 individual checks across them, plus the accessibility harness). CI runs type-check, lint, the notices check, the tests, the web build, the Android build, and checks on the built APK (see below).

## Download

The only published build is the sideloaded APK of **v1.9.0**, which does not yet include most features above:

**[Download Vach.apk](https://github.com/bhagatshivam/Vach/releases/latest/download/Vach.apk)**

Open the link on an Android phone, download, then open the file and allow installs from that source when Android asks. Requires Android 7.0 or newer. Chrome and Play Protect may warn about an unknown app: choose **Download anyway** / **More details, Install anyway**.

**Verify it (optional).** Every release is signed with the same key; its certificate SHA-256 is

```
76:4D:06:30:1A:99:9B:76:49:CF:C6:D6:B6:DC:D1:56:87:C1:16:25:89:55:9B:A5:C3:7B:8C:9C:35:F8:27:FF
```

Check it with `apksigner verify --print-certs Vach.apk` (Android SDK build-tools): the `certificate SHA-256 digest` line must match. Each release's notes also list the APK file's own SHA-256. A Google Play build, once published, is signed by Google's key, so its fingerprint will differ from this one.

**Test builds.** Every push builds a **minified release-test APK** in GitHub Actions (artifact `vach-release-test-NOT-FOR-UPLOAD`, installs as "Vach RT", signed with a throw-away debug key, never published) so the real R8-minified code can be tried before a release.

## Build

Requires Node 22 and JDK 21. The Android SDK is fetched by Gradle.

```bash
npm ci
npm run build           # type-checks, then builds the web UI into dist/
npx cap sync android    # copies the web build into the native project
cd android
./gradlew assembleDebug # app/build/outputs/apk/debug/app-debug.apk
```

Checks: `npm run lint`, `npm test`, `npm run notices:check`. The Chromium harnesses are in `scripts/verify/` (each file's header says how to run it; they need Playwright with a Chromium).

How a release is cut (the tag is the version, signed APK and Play bundle): [docs/RELEASING.md](docs/RELEASING.md) and [docs/release-signing.md](docs/release-signing.md). CI also verifies the built APK: no permissions, no unexpected exported component, plugin and bridge method names survive minification, no native libraries (16 KB page size).

## Third-party licences

`THIRD_PARTY_NOTICES.txt` and the About screen list every production dependency (47 components) with its licence text, generated from the lockfile by `npm run notices`. CI fails on an unknown or non-permissive licence or on stale notices.

## Known limits

- **Not yet confirmed on real files or a phone.** Everything above was verified with generated fixtures, the small sample books in `samples/`, and desktop Chromium. I have not confirmed, on a real phone: the features added after v1.9.0 (search, contents, Word, PDF pictures, the hardening changes) against a real library; the Kotlin changes to the folder scan with a very large folder; the minified build running; TalkBack; large font scales; the dark-mode launch screen; or the Android WebView's behaviour with the highlight API in search. A real Hindi/Marathi book has not been tried.
- PDF text is **reflowed**, so complex layouts (multi-column papers, heavy footnotes) read worse than in a PDF viewer. Scanned PDFs show as page pictures, with no text search or restyling.
- Password-protected PDFs and the legacy `.doc` format are not supported. Links to external web addresses inside books are plain text.
- Two books with the same file name and size share one reading position.
- A table with tens of thousands of rows (or a PDF page that takes more than 15 s to parse) is slow but bounded.
- No sync between devices, no annotations, no custom font upload.
- Debug builds (package `com.vach.reader.debug`) and release-test builds (`com.vach.reader.releasetest`) install beside the release build.
