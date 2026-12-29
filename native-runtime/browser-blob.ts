/** Reads a Blob the one way React Native has: its Blob has no `arrayBuffer()` and no `text()`. */
function read<T>(start: (reader: FileReader) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as T);
    reader.onerror = () => reject(reader.error ?? new Error('The data could not be read.'));
    start(reader);
  });
}

/** `blob.arrayBuffer()` */
export const bytesOf = (blob: Blob): Promise<ArrayBuffer> => (isBytes(blob) ? blob.arrayBuffer() : read((reader) => reader.readAsArrayBuffer(blob)));

/** `blob.text()` */
export const textOf = (blob: Blob): Promise<string> => (isBytes(blob) ? blob.text() : read((reader) => reader.readAsText(blob)));

/** Expo and Hermes have both, and the types of React Native name neither. */
const letters = globalThis as unknown as { TextEncoder: new () => { encode(text: string): Uint8Array }; TextDecoder: new () => { decode(bytes: Uint8Array): string } };

type Part = Uint8Array | Blob | ByteBlob;

/** A Blob that holds bytes, which React Native's own does not: that one takes texts and other blobs, and throws for the rest. */
export class ByteBlob {
  readonly size: number;
  readonly type: string;
  readonly lastModified: number;

  constructor(private readonly parts: readonly Part[], type = '', lastModified = Date.now()) {
    this.type = type.toLowerCase();
    this.lastModified = lastModified;
    this.size = parts.reduce((sum, part) => sum + ('byteLength' in part ? part.byteLength : part.size), 0);
  }

  async bytes(): Promise<Uint8Array<ArrayBuffer>> {
    const all = new Uint8Array(this.size);
    let at = 0;
    for (const part of this.parts) {
      const bytes = 'byteLength' in part ? part : new Uint8Array(await bytesOf(part as Blob));
      all.set(bytes, at);
      at += bytes.byteLength;
    }
    return all;
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    return this.bytes().then(({ buffer }) => buffer);
  }

  text(): Promise<string> {
    return this.bytes().then((bytes) => new letters.TextDecoder().decode(bytes));
  }

  slice(start = 0, end = this.size, type = ''): ByteBlob {
    const place = (at: number): number => Math.min(this.size, Math.max(0, at < 0 ? this.size + at : at));
    const [from, to] = [place(start), place(end)];
    const parts: Part[] = [];
    let at = 0;
    for (const part of this.parts) {
      const length = 'byteLength' in part ? part.byteLength : part.size;
      const [a, b] = [Math.max(0, from - at), Math.min(length, to - at)];
      if (a < b) parts.push('byteLength' in part ? part.subarray(a, b) : (part.slice(a, b) as Part));
      at += length;
    }
    return new ByteBlob(parts, type);
  }
}

/** Whether a Blob holds bytes of its own. */
export const isBytes = (blob: unknown): blob is ByteBlob => blob instanceof ByteBlob;

/** `new Blob(parts, { type })` for parts that may be bytes. As in a browser it holds them as they are now. */
export function blobFrom(parts: readonly unknown[] = [], { type = '', lastModified = Date.now() }: { type?: string; lastModified?: number } = {}): Blob {
  if (parts.every((part) => typeof part === 'string' || part instanceof Blob)) return new Blob(parts as (string | Blob)[], { type, lastModified });
  const held = parts.map((part): Part => {
    if (part instanceof ArrayBuffer) return new Uint8Array(part.slice(0));
    if (ArrayBuffer.isView(part)) return new Uint8Array(part.buffer, part.byteOffset, part.byteLength).slice();
    return part instanceof Blob || isBytes(part) ? part : new letters.TextEncoder().encode(String(part));
  });
  return new ByteBlob(held, type, lastModified) as unknown as Blob;
}
