/**
 * node:https and node:zlib for the browser build. They are imported at the top of the font modules, which a browser
 * conversion loads; what they do is never reached there: Google Fonts is asked only behind the `fonts` option, which
 * the playground never sets, and a font file cannot be read from the in-memory file system. Each call says so.
 */
function unavailable(call: string): never {
  throw new Error(`${call}: not available in the browser build of morph`);
}

export const request = (): never => unavailable('https.request');
export const inflateSync = (): never => unavailable('zlib.inflateSync');
export const brotliDecompressSync = (): never => unavailable('zlib.brotliDecompressSync');

export default { request, inflateSync, brotliDecompressSync };
