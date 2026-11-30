import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DOCX_MAX_ENTRIES, DOCX_MAX_PART_BYTES, convertDocx } from '../lib/docxConvert';
import { DocxError } from '../lib/docxError';

// H-02: a .docx that unpacks to far more than its size says must be refused before anything is converted (mammoth held 5 GB for a 120 MB document.xml).
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const body = (b: string) => `<?xml version="1.0"?><w:document ${W}><w:body>${b}</w:body></w:document>`;
async function docx(files: Record<string, string | Uint8Array>) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
  for (const [name, data] of Object.entries(files)) zip.file(name, data, { compression: 'DEFLATE' });
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('a Word document that unpacks to far more than it says', () => {
  it('a part over the limit is refused with a sentence, quickly, without being converted', async () => {
    const big = new Uint8Array(DOCX_MAX_PART_BYTES + 1024 * 1024).fill(32); // ~41 MB of spaces: a few KB zipped
    const buffer = await docx({ 'word/document.xml': body('<w:p><w:r><w:t>x</w:t></w:r></w:p>'), 'word/pad.xml': big });
    expect(buffer.byteLength).toBeLessThan(200_000);
    const started = performance.now();
    const error = await convertDocx(buffer).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DocxError);
    expect((error as DocxError).code).toBe('too-large');
    expect((error as DocxError).message).toMatch(/far more than Vach can safely open/);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('a document.xml over the limit is refused too (the part mammoth would hold 40 times over)', async () => {
    const buffer = await docx({ 'word/document.xml': body('<w:p><w:r><w:t>x</w:t></w:r></w:p>') + ' '.repeat(DOCX_MAX_PART_BYTES + 100) });
    const error = await convertDocx(buffer).catch((e: unknown) => e);
    expect((error as DocxError).code).toBe('too-large');
  });

  it('too many entries is refused', async () => {
    const files: Record<string, string> = { 'word/document.xml': body('<w:p><w:r><w:t>x</w:t></w:r></w:p>') };
    for (let i = 0; i <= DOCX_MAX_ENTRIES; i++) files[`junk/${i}.txt`] = 'x';
    const error = await convertDocx(await docx(files)).catch((e: unknown) => e);
    expect((error as DocxError).code).toBe('too-large');
  }, 60000);

  it('an ordinary document, and one with a few MB of pictures, converts as before', async () => {
    const plain = await convertDocx(await docx({ 'word/document.xml': body('<w:p><w:r><w:t>Hello Vach</w:t></w:r></w:p>') }));
    expect(plain.html).toContain('Hello Vach');
    const withMedia = await convertDocx(await docx({ 'word/document.xml': body('<w:p><w:r><w:t>With a picture part</w:t></w:r></w:p>'), 'word/media/image1.png': new Uint8Array(3 * 1024 * 1024) }));
    expect(withMedia.html).toContain('With a picture part');
  });
});
