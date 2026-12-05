import { brotliDecompressSync, inflateSync } from 'node:zlib';

/**
 * The few numbers Next.js reads from a font file (with fontkit) to build its adjusted fallback face: the vertical
 * metrics of `hhea`, `head`'s units per em, and the advance of a character through `cmap` and `hmtx`.
 */
export interface FontMetrics {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  lineGap: number;
  /** the advance width of the glyph a code point maps to (glyph 0 when the font has none, as fontkit gives) */
  advance(codePoint: number): number;
  /** whether the font maps the code point to a glyph */
  has(codePoint: number): boolean;
}

/** WOFF2's known table tags, by the index its table directory stores in place of the tag. */
const WOFF2_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

const NEEDED = new Set(['head', 'hhea', 'hmtx', 'cmap']);

/** The tables a TrueType / OpenType file holds, by tag. */
function sfntTables(b: Buffer): Map<string, Buffer> {
  const tables = new Map<string, Buffer>();
  const count = b.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const rec = 12 + i * 16;
    const tag = b.toString('latin1', rec, rec + 4);
    const offset = b.readUInt32BE(rec + 8);
    const length = b.readUInt32BE(rec + 12);
    if (NEEDED.has(tag)) tables.set(tag, b.subarray(offset, offset + length));
  }
  return tables;
}

/** WOFF 1.0: each table zlib-compressed on its own (or stored as is). */
function woffTables(b: Buffer): Map<string, Buffer> {
  const tables = new Map<string, Buffer>();
  const count = b.readUInt16BE(12);
  for (let i = 0; i < count; i++) {
    const rec = 44 + i * 20;
    const tag = b.toString('latin1', rec, rec + 4);
    const offset = b.readUInt32BE(rec + 4);
    const compLength = b.readUInt32BE(rec + 8);
    const origLength = b.readUInt32BE(rec + 12);
    if (!NEEDED.has(tag)) continue;
    const data = b.subarray(offset, offset + compLength);
    tables.set(tag, compLength < origLength ? inflateSync(data) : data);
  }
  return tables;
}

/** WOFF 2.0: one Brotli stream of every table in directory order; null when a table this reader needs is transformed. */
function woff2Tables(b: Buffer): Map<string, Buffer> | null {
  if (b.toString('latin1', 4, 8) === 'ttcf') return null;
  const count = b.readUInt16BE(12);
  const compressedSize = b.readUInt32BE(20);
  let at = 48;
  const base128 = (): number => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = b.readUInt8(at++);
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error('bad UIntBase128');
  };
  const dir: { tag: string; length: number; transformed: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    const flags = b.readUInt8(at++);
    let tag = WOFF2_TAGS[flags & 0x3f] ?? '';
    if ((flags & 0x3f) === 0x3f) {
      tag = b.toString('latin1', at, at + 4);
      at += 4;
    }
    const version = flags >> 6;
    const origLength = base128();
    // glyf and loca are transformed unless version 3; every other table is transformed unless version 0
    const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
    const length = transformed ? base128() : origLength;
    dir.push({ tag, length, transformed });
  }
  const data = brotliDecompressSync(b.subarray(at, at + compressedSize));
  const tables = new Map<string, Buffer>();
  let offset = 0;
  for (const entry of dir) {
    if (NEEDED.has(entry.tag)) {
      if (entry.transformed) return null;
      tables.set(entry.tag, data.subarray(offset, offset + entry.length));
    }
    offset += entry.length;
  }
  return tables;
}

/** A code point to glyph lookup from `cmap`, preferring the subtables fontkit prefers; null for a format it cannot read. */
function cmapLookup(cmap: Buffer): ((cp: number) => number) | null {
  const count = cmap.readUInt16BE(2);
  const subtables = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const rec = 4 + i * 8;
    subtables.set(`${cmap.readUInt16BE(rec)},${cmap.readUInt16BE(rec + 2)}`, cmap.readUInt32BE(rec + 4));
  }
  for (const key of ['3,10', '0,6', '0,4', '3,1', '0,3', '0,2', '0,1', '0,0']) {
    const offset = subtables.get(key);
    if (offset === undefined) continue;
    const t = cmap.subarray(offset);
    const format = t.readUInt16BE(0);
    if (format === 12) {
      const groups = t.readUInt32BE(12);
      return (cp) => {
        for (let g = 0; g < groups; g++) {
          const rec = 16 + g * 12;
          const start = t.readUInt32BE(rec);
          const end = t.readUInt32BE(rec + 4);
          if (cp >= start && cp <= end) return t.readUInt32BE(rec + 8) + (cp - start);
        }
        return 0;
      };
    }
    if (format === 4) {
      const segCount = t.readUInt16BE(6) / 2;
      const ends = 14;
      const starts = ends + segCount * 2 + 2;
      const deltas = starts + segCount * 2;
      const ranges = deltas + segCount * 2;
      return (cp) => {
        for (let s = 0; s < segCount; s++) {
          if (cp > t.readUInt16BE(ends + s * 2)) continue;
          const start = t.readUInt16BE(starts + s * 2);
          if (cp < start) return 0;
          const delta = t.readInt16BE(deltas + s * 2);
          const rangeOffset = t.readUInt16BE(ranges + s * 2);
          if (rangeOffset === 0) return (cp + delta) & 0xffff;
          const glyph = t.readUInt16BE(ranges + s * 2 + rangeOffset + (cp - start) * 2);
          return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
        }
        return 0;
      };
    }
    return null;
  }
  return null;
}

/**
 * Reads a TrueType, OpenType, WOFF or WOFF2 file's metrics. Null when the file is not one of those or holds its
 * metrics in a form this reader does not follow (a collection, a transformed `hmtx`, a cmap format other than 4 or 12).
 */
export function readFontMetrics(bytes: Buffer): FontMetrics | null {
  try {
    const sig = bytes.toString('latin1', 0, 4);
    const tables = sig === 'wOF2' ? woff2Tables(bytes) : sig === 'wOFF' ? woffTables(bytes) : sig === 'OTTO' || sig === 'true' || bytes.readUInt32BE(0) === 0x00010000 ? sfntTables(bytes) : null;
    const head = tables?.get('head');
    const hhea = tables?.get('hhea');
    const hmtx = tables?.get('hmtx');
    const cmap = tables?.get('cmap');
    if (!head || !hhea || !hmtx || !cmap) return null;
    const lookup = cmapLookup(cmap);
    if (!lookup) return null;
    const metrics = hhea.readUInt16BE(34);
    if (!metrics) return null;
    return {
      unitsPerEm: head.readUInt16BE(18),
      ascent: hhea.readInt16BE(4),
      descent: hhea.readInt16BE(6),
      lineGap: hhea.readInt16BE(8),
      advance: (cp) => hmtx.readUInt16BE(Math.min(lookup(cp), metrics - 1) * 4),
      has: (cp) => lookup(cp) !== 0,
    };
  } catch (error) {
    if (error instanceof RangeError || (error instanceof Error && /UIntBase128|decompress|incorrect header|invalid/i.test(error.message))) return null;
    throw error;
  }
}
