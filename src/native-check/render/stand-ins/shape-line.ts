import type { Props } from '../react.js';

export interface Point {
  x: number;
  y: number;
}

/** Into how many straight pieces a curve is cut to be measured: a round of 100 is then right to a hundredth. */
const PIECES = 64;
/** How many numbers each command of a path takes. */
const TAKES: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** The lines a shape of react-native-svg is drawn along, its curves cut into straight pieces. */
export function linesOf(kind: string, props: Props): Point[][] {
  const n = (name: string): number => Number.parseFloat(String(props[name] ?? 0)) || 0;
  if (kind === 'Path') return pathLines(String(props['d'] ?? ''));
  if (kind === 'Line') return [[{ x: n('x1'), y: n('y1') }, { x: n('x2'), y: n('y2') }]];
  if (kind === 'Circle' || kind === 'Ellipse') return [round(n('cx'), n('cy'), kind === 'Circle' ? n('r') : n('rx'), kind === 'Circle' ? n('r') : n('ry'))];
  if (kind === 'Polygon' || kind === 'Polyline') {
    const given = (String(props['points'] ?? '').match(NUMBER) ?? []).map(Number);
    const points = Array.from({ length: given.length >> 1 }, (_, i) => ({ x: given[i * 2] ?? 0, y: given[i * 2 + 1] ?? 0 }));
    return [kind === 'Polygon' && points[0] ? [...points, points[0]] : points];
  }
  if (kind === 'Rect') {
    const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
    // one radius given is both
    const rx = Math.min(props['rx'] === undefined ? n('ry') : n('rx'), w / 2);
    const ry = Math.min(props['ry'] === undefined ? n('rx') : n('ry'), h / 2);
    const corner = (dx: number, dy: number): string => (rx && ry ? `a${rx} ${ry} 0 0 1 ${dx} ${dy}` : '');
    return pathLines(`M${x + rx} ${y}h${w - 2 * rx}${corner(rx, ry)}v${h - 2 * ry}${corner(-rx, ry)}h${2 * rx - w}${corner(-rx, -ry)}v${2 * ry - h}${corner(rx, -ry)}z`);
  }
  return [];
}

export const lengthOf = (lines: readonly Point[][]): number => lines.reduce((sum, line) => sum + line.reduce((s, p, i) => s + between(line[i - 1] ?? p, p), 0), 0);

/** The point a way along the lines; the first one before their start, the last one after their end. */
export function pointAlong(lines: readonly Point[][], far: number): Point {
  let left = Math.max(0, far);
  let last: Point = lines[0]?.[0] ?? { x: 0, y: 0 };
  for (const line of lines) {
    for (const [i, to] of line.entries()) {
      const from = line[i - 1] ?? to;
      const step = between(from, to);
      if (step > 0 && left <= step) return { x: from.x + ((to.x - from.x) * left) / step, y: from.y + ((to.y - from.y) * left) / step };
      left -= step;
      last = to;
    }
  }
  return last;
}

/** The box around the lines, without their stroke. */
export function boxOf(lines: readonly Point[][]): { x: number; y: number; width: number; height: number } {
  const all = lines.flat();
  if (!all.length) return { x: 0, y: 0, width: 0, height: 0 };
  const [xs, ys] = [all.map((p) => p.x), all.map((p) => p.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The handle a smooth curve mirrors, and the kind of curve it belongs to. */
interface Handle {
  of: 'C' | 'Q';
  point: Point;
}

const between = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);
const cut = (at: (t: number) => Point): Point[] => Array.from({ length: PIECES }, (_, i) => at((i + 1) / PIECES));
const round = (cx: number, cy: number, rx: number, ry: number): Point[] => [{ x: cx + rx, y: cy }, ...cut((t) => ({ x: cx + rx * Math.cos(t * 2 * Math.PI), y: cy + ry * Math.sin(t * 2 * Math.PI) }))];
const cubic = (a: Point, b: Point, c: Point, d: Point): Point[] => {
  const along = (p: number, q: number, r: number, s: number, t: number): number => (1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * q + 3 * (1 - t) * t ** 2 * r + t ** 3 * s;
  return cut((t) => ({ x: along(a.x, b.x, c.x, d.x, t), y: along(a.y, b.y, c.y, d.y, t) }));
};
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** The numbers after a command. The two flags of an arc may stand against what follows: `a1 1 0 01.5 1`. */
function numbersOf(command: string, text: string): number[] {
  if (command !== 'A') return (text.match(NUMBER) ?? []).map(Number);
  const found: number[] = [];
  const next = new RegExp(NUMBER.source, 'iy');
  for (let at = 0; at < text.length; ) {
    if (/[\s,]/.test(text.charAt(at))) at++;
    else if (/^[34]$/.test(String(found.length % 7))) {
      found.push(Number(text.charAt(at)));
      at++;
    } else {
      next.lastIndex = at;
      const number = next.exec(text)?.[0];
      if (!number) break;
      found.push(Number(number));
      at += number.length;
    }
  }
  return found;
}

function pathLines(d: string): Point[][] {
  const lines: Point[][] = [];
  let line: Point[] = [];
  let at: Point = { x: 0, y: 0 };
  let start = at;
  let handle = null as Handle | null;
  const go = (points: Point[]): void => {
    if (!line.length) lines.push((line = [at]));
    line.push(...points);
    at = points.at(-1) ?? at;
  };
  for (const [, letter = '', rest = ''] of d.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi)) {
    const command = letter.toUpperCase();
    const given = numbersOf(command, rest);
    const takes = TAKES[command] ?? 0;
    const isNear = letter !== command;
    for (let i = 0; i === 0 || i + takes <= given.length; i += takes || 1) {
      if (takes && given.length < takes) break;
      const v = given.slice(i, i + takes) as [number, number, number, number, number, number, number];
      const from = at;
      const point = (k: number): Point => (isNear ? { x: from.x + (v[k] ?? 0), y: from.y + (v[k + 1] ?? 0) } : { x: v[k] ?? 0, y: v[k + 1] ?? 0 });
      const mirrored = (of: 'C' | 'Q'): Point => (handle?.of === of ? { x: 2 * from.x - handle.point.x, y: 2 * from.y - handle.point.y } : from);
      let held: Handle | null = null;
      if (command === 'Z') {
        go([start]);
        line = [];
        break;
      } else if (command === 'M') {
        // more pairs after the first are lines
        if (i > 0) go([point(0)]);
        else {
          at = start = point(0);
          line = [];
        }
      } else if (command === 'L') go([point(0)]);
      else if (command === 'H') go([{ x: isNear ? from.x + v[0] : v[0], y: from.y }]);
      else if (command === 'V') go([{ x: from.x, y: isNear ? from.y + v[0] : v[0] }]);
      else if (command === 'C' || command === 'S') {
        const isSmooth = command === 'S';
        const second = point(isSmooth ? 0 : 2);
        go(cubic(from, isSmooth ? mirrored('C') : point(0), second, point(isSmooth ? 2 : 4)));
        held = { of: 'C', point: second };
      } else if (command === 'Q' || command === 'T') {
        const q = command === 'T' ? mirrored('Q') : point(0);
        const to = point(command === 'T' ? 0 : 2);
        const near = (p: Point): Point => ({ x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) });
        go(cubic(from, near(from), near(to), to));
        held = { of: 'Q', point: q };
      } else if (command === 'A') go(arc(from, v, point(5)));
      handle = held;
    }
  }
  return lines;
}

/** An arc between two points, from its ends to its middle as the SVG specification works it out (B.2.4). */
function arc(from: Point, [wide, high, turn, isLarge, isSweep]: readonly number[], to: Point): Point[] {
  let rx = Math.abs(wide ?? 0);
  let ry = Math.abs(high ?? 0);
  if (!rx || !ry || between(from, to) === 0) return [to];
  const phi = ((turn ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const [hx, hy] = [(from.x - to.x) / 2, (from.y - to.y) / 2];
  const [x, y] = [cos * hx + sin * hy, cos * hy - sin * hx];
  // radii too small to reach are made just long enough
  const over = Math.sqrt((x / rx) ** 2 + (y / ry) ** 2);
  if (over > 1) [rx, ry] = [rx * over, ry * over];
  const share = (rx * y) ** 2 + (ry * x) ** 2;
  const side = (isLarge === isSweep ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - share) / share));
  const [mx, my] = [(side * rx * y) / ry, (-side * ry * x) / rx];
  const [cx, cy] = [cos * mx - sin * my + (from.x + to.x) / 2, sin * mx + cos * my + (from.y + to.y) / 2];
  const first = Math.atan2((y - my) / ry, (x - mx) / rx);
  let sweep = Math.atan2((-y - my) / ry, (-x - mx) / rx) - first;
  if (isSweep && sweep < 0) sweep += 2 * Math.PI;
  if (!isSweep && sweep > 0) sweep -= 2 * Math.PI;
  return cut((t) => {
    const [px, py] = [rx * Math.cos(first + sweep * t), ry * Math.sin(first + sweep * t)];
    return { x: cx + cos * px - sin * py, y: cy + sin * px + cos * py };
  });
}
