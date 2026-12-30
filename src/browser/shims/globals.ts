/**
 * The Node globals morph's dependencies touch (`process`, `Buffer`), injected into the browser build by esbuild in
 * place of the free names. Only the pieces they read are here.
 */

export const process = {
  env: { NODE_ENV: 'production' } as Record<string, string | undefined>,
  platform: 'browser',
  argv: [] as string[],
  version: '',
  versions: {} as Record<string, string>,
  cwd: (): string => '/',
  nextTick: (fn: (...args: unknown[]) => void, ...args: unknown[]): void => void queueMicrotask(() => fn(...args)),
  emitWarning: (): void => {},
};

const encoder = new TextEncoder();

/** Bytes that can say themselves in base64, as Node's do: a .morph file holds its pictures that way. */
class Bytes extends Uint8Array {
  override toString(encoding?: string): string {
    if (encoding !== 'base64') return new TextDecoder().decode(this);
    let text = '';
    // in pieces: a call takes only so many arguments
    for (let at = 0; at < this.length; at += 0x8000) text += String.fromCharCode(...this.subarray(at, at + 0x8000));
    return btoa(text);
  }
}

/** What Node reads out of a text that is not base64 is whatever can be read; the caller compares and refuses. */
function fromBase64(text: string): string {
  try {
    return atob(text);
  } catch {
    return '';
  }
}

export const Buffer = {
  byteLength: (text: string): number => encoder.encode(text).length,
  isBuffer: (_value: unknown): boolean => false,
  /** bytes from a string ('latin1' one byte per character, 'base64', else UTF-8) or from a list of numbers; the font modules take their magic numbers this way */
  from: (value: string | ArrayLike<number>, encoding?: string): Uint8Array => {
    if (typeof value !== 'string') return Bytes.from(value);
    const text = encoding === 'base64' ? fromBase64(value) : encoding === 'latin1' ? value : null;
    return text === null ? new Bytes(encoder.encode(value)) : Bytes.from(text, (c) => c.charCodeAt(0) & 0xff);
  },
  concat: (parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  },
};
