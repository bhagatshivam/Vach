// Turns the bytes of a chapter or package file into text. EPUB says UTF-8, but older books and converters produce UTF-16 (with a byte-order mark) and
// files that declare ISO-8859-1 / windows-1252 / Shift_JIS ...; decoding those as UTF-8 gives a page of replacement characters.

/** The encoding a file announces: a byte-order mark first, then an XML declaration or a <meta charset> in its first kilobyte. */
export function detectEncoding(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  let head = '';
  const n = Math.min(bytes.length, 1024);
  for (let i = 0; i < n; i++) head += String.fromCharCode(bytes[i]);
  const declared = /<\?xml[^>]*encoding\s*=\s*["']([A-Za-z0-9._:-]+)["']/i.exec(head)?.[1] ?? /<meta[^>]*charset\s*=\s*["']?([A-Za-z0-9._:-]+)/i.exec(head)?.[1];
  return declared ? declared.toLowerCase() : 'utf-8';
}

/** Decodes `bytes` as the encoding they announce (UTF-8 when they announce nothing or something unknown). Never throws. */
export function decodeMarkup(bytes: Uint8Array): string {
  const label = detectEncoding(bytes);
  if (label !== 'utf-8' && label !== 'utf8') {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // an encoding this WebView does not know: fall through to UTF-8
    }
  }
  return new TextDecoder().decode(bytes);
}
