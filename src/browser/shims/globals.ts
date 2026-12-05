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

export const Buffer = {
  byteLength: (text: string): number => encoder.encode(text).length,
  isBuffer: (_value: unknown): boolean => false,
  /** bytes from a string ('latin1' one byte per character, else UTF-8) or from a list of numbers; the font modules take their magic numbers this way */
  from: (value: string | number[], encoding?: string): Uint8Array => {
    if (typeof value !== 'string') return Uint8Array.from(value);
    return encoding === 'latin1' ? Uint8Array.from(value, (c) => c.charCodeAt(0) & 0xff) : encoder.encode(value);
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
