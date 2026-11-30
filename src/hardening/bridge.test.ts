import { describe, expect, it } from 'vitest';
import { DEFAULT_CHUNK_BYTES, FileTooLargeError, MAX_BOOK_BYTES, NATIVE_MAX_CHUNK_BYTES, createFileSource, decodeBase64Into, readAll, readRange, type ChunkTransport } from '../lib/fileBridge';

// The JS side of the storage bridge under attack: hostile arguments, files that change or vanish while open, garbage from the native side, floods of concurrent reads.
const b64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
function fileTransport(file: () => Uint8Array | Error, calls: Array<[number, number]> = []): ChunkTransport {
  return {
    getSize: async () => {
      const f = file();
      if (f instanceof Error) throw f;
      return f.length;
    },
    readChunk: async (_uri, offset, length) => {
      calls.push([offset, length]);
      const f = file();
      if (f instanceof Error) throw f;
      const slice = f.slice(offset, offset + length);
      return { base64: b64(slice), length: slice.length };
    },
  };
}
const data = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

describe('arguments are refused before anything native is called', () => {
  it.each([[-1, 10], [1.5, 10], [NaN, 10], [Infinity, 10], [2 ** 60, 10], [0, -1], [0, 0.5], [0, NaN], [0, Infinity]])('offset %s, length %s', async (offset, length) => {
    const calls: Array<[number, number]> = [];
    const transport = fileTransport(() => data(100), calls);
    if (length === 0) return;
    await expect(readRange('content://x', offset, length, { transport })).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });

  it('a request bigger than the largest book is refused with a sentence; a request of 0 bytes is empty', async () => {
    const transport = fileTransport(() => data(10));
    await expect(readRange('content://x', 0, MAX_BOOK_BYTES + 1, { transport })).rejects.toBeInstanceOf(FileTooLargeError);
    expect((await readRange('content://x', 0, 0, { transport })).length).toBe(0);
  });

  it('never asks the native side for more than its chunk ceiling in one call, however large a chunk is requested', async () => {
    const calls: Array<[number, number]> = [];
    const file = data(10 * 1024 * 1024);
    await readRange('content://x', 0, file.length, { transport: fileTransport(() => file, calls), chunkBytes: 1e12 });
    expect(Math.max(...calls.map(([, l]) => l))).toBeLessThanOrEqual(NATIVE_MAX_CHUNK_BYTES);
    const small: Array<[number, number]> = [];
    await readRange('content://x', 0, 1000, { transport: fileTransport(() => file, small), chunkBytes: -5 });
    expect(small.every(([, l]) => l >= 1)).toBe(true);
  });
});

describe('the file is not what it was', () => {
  it('a zero-byte file is refused with a sentence; a file over the limit too', async () => {
    await expect(createFileSource('content://x', { transport: fileTransport(() => new Uint8Array(0)) })).rejects.toThrow('This file is empty');
    await expect(readAll('content://x', { transport: { getSize: async () => MAX_BOOK_BYTES + 1, readChunk: async () => ({ base64: '' }) } })).rejects.toBeInstanceOf(FileTooLargeError);
  });

  it('deleted while open: the next read fails with the native error, not a hang', async () => {
    let gone = false;
    const source = await createFileSource('content://x', { transport: fileTransport(() => (gone ? new Error('File is no longer accessible') : data(5000))) });
    expect((await source.read(0, 100)).length).toBe(100);
    gone = true;
    await expect(source.read(100, 200)).rejects.toThrow('File is no longer accessible');
  });

  it('truncated while open: a read past the new end is short (the caller sees it), never padded or thrown at', async () => {
    let size = 5000;
    const source = await createFileSource('content://x', { transport: fileTransport(() => data(size)) });
    size = 1000;
    expect((await source.read(900, 1100)).length).toBe(100);
    expect((await source.read(2000, 2100)).length).toBe(0);
  });

  it('truncated while being read whole: said in words', async () => {
    let calls = 0;
    const transport: ChunkTransport = {
      getSize: async () => 3 * 1024 * 1024,
      readChunk: async (_u, _offset, length) => {
        calls++;
        const available = calls === 1 ? length : 10; // the file shrank after the first chunk
        return { base64: b64(data(available)), length: available };
      },
    };
    await expect(readAll('content://x', { transport, chunkBytes: DEFAULT_CHUNK_BYTES })).rejects.toThrow(/changed while it was being read/);
  });

  it('size reported as a lie (negative, fractional, not a number) is refused', async () => {
    for (const size of [-1, 1.5, NaN, 2 ** 60]) {
      await expect(readAll('content://x', { transport: { getSize: async () => size, readChunk: async () => ({ base64: '' }) } })).rejects.toThrow();
    }
  });
});

describe('garbage from the native side', () => {
  it('more bytes than were asked for, invalid base64, and a chunk that does not fit the buffer are errors, not corruption', async () => {
    await expect(readRange('content://x', 0, 10, { transport: { getSize: async () => 100, readChunk: async () => ({ base64: b64(data(50)) }) } })).rejects.toThrow();
    await expect(readRange('content://x', 0, 10, { transport: { getSize: async () => 100, readChunk: async () => ({ base64: '!!!not base64!!!' }) } })).rejects.toThrow();
    expect(() => decodeBase64Into(b64(data(20)), new Uint8Array(10), 0)).toThrow(RangeError);
  });

  it('a rejected native call surfaces as the rejection', async () => {
    await expect(readRange('content://x', 0, 10, { transport: { getSize: async () => 100, readChunk: async () => Promise.reject(new Error('Invalid \'length\'')) } })).rejects.toThrow("Invalid 'length'");
  });
});

describe('cancelling and concurrency', () => {
  it('an aborted read stops at the next chunk and does not keep reading for nobody', async () => {
    const controller = new AbortController();
    const calls: Array<[number, number]> = [];
    const file = data(8 * 1024 * 1024);
    const transport: ChunkTransport = {
      getSize: async () => file.length,
      readChunk: async (_u, o, l) => {
        calls.push([o, l]);
        if (calls.length === 2) controller.abort();
        return { base64: b64(file.slice(o, o + l)), length: l };
      },
    };
    await expect(readRange('content://x', 0, file.length, { transport, signal: controller.signal })).rejects.toThrow();
    expect(calls.length).toBeLessThan(5);
  });

  it('50 reads in flight at once each get their own bytes', async () => {
    const file = data(2 * 1024 * 1024);
    const source = await createFileSource('content://x', { transport: fileTransport(() => file) });
    const reads = await Promise.all(Array.from({ length: 50 }, (_, i) => source.read(i * 1000, i * 1000 + 777)));
    reads.forEach((got, i) => expect(Array.from(got)).toEqual(Array.from(file.slice(i * 1000, i * 1000 + 777))));
  });
});
