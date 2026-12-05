/** A source map's mappings, decoded: for each generated line, its segments sorted by generated column. */
export type DecodedLines = { col: number; line: number }[][];

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const DIGIT = new Map([...B64].map((c, i) => [c, i]));

/** Decodes a v3 `mappings` string, keeping each segment's generated column and original line (one source). */
export function decodeMappings(mappings: string): DecodedLines {
  const lines: DecodedLines = [];
  let srcLine = 0;
  for (const lineText of mappings.split(';')) {
    const segments: { col: number; line: number }[] = [];
    let genCol = 0;
    for (const segment of lineText.split(',')) {
      if (!segment) continue;
      const values = vlq(segment);
      genCol += values[0] ?? 0;
      if (values.length >= 4) {
        srcLine += values[2] ?? 0;
        segments.push({ col: genCol, line: srcLine });
      }
    }
    segments.sort((a, b) => a.col - b.col);
    lines.push(segments);
  }
  return lines;
}

function vlq(segment: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const c of segment) {
    const digit = DIGIT.get(c) ?? 0;
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
      continue;
    }
    out.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }
  return out;
}

/** The original 0-based line of a generated position: the last segment at or before the column, on that line only. */
export function originalLine(lines: DecodedLines, line: number, col: number): number | null {
  const segments = lines[line];
  if (!segments?.length) return null;
  let found: number | null = null;
  for (const s of segments) {
    if (s.col > col) break;
    found = s.line;
  }
  return found;
}
