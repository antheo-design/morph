/** How long the line of a shape is and the box it fills, worked out from its attributes. */

type Point = [x: number, y: number];
type Attributes = { [name: string]: unknown };

export interface ShapeFacts {
  length: number;
  box: { x: number; y: number; width: number; height: number };
}

/** Into how many straight pieces a curve is cut: enough for a length that is right to a tenth of a percent. */
const PIECES = 64;

const count = (value: unknown): number => parseFloat(String(value ?? 0)) || 0;

/** How many numbers each command of a path takes. */
const TAKES: { [command: string]: number } = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function curve(points: Point[], at: (t: number) => Point): void {
  for (let i = 1; i <= PIECES; i++) points.push(at(i / PIECES));
}

/** An arc of an ellipse as SVG writes it, from its two ends (the way back to its middle is in SVG's appendix B.2.4). */
function arc(points: Point[], [x1, y1]: Point, [rx, ry, turn, large, sweep, x2, y2]: readonly number[]): void {
  const [endX, endY] = [x2 ?? 0, y2 ?? 0];
  let [a, b] = [Math.abs(rx ?? 0), Math.abs(ry ?? 0)];
  if (!a || !b || (x1 === endX && y1 === endY)) return void points.push([endX, endY]);
  const angle = ((turn ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [halfX, halfY] = [(x1 - endX) / 2, (y1 - endY) / 2];
  const [px, py] = [cos * halfX + sin * halfY, -sin * halfX + cos * halfY];
  // an ellipse too small to reach both ends grows until it does
  const grow = Math.sqrt((px * px) / (a * a) + (py * py) / (b * b));
  if (grow > 1) [a, b] = [a * grow, b * grow];
  const over = a * a * b * b - a * a * py * py - b * b * px * px;
  const reach = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, over / (a * a * py * py + b * b * px * px)));
  const [cx, cy] = [(reach * a * py) / b, (-reach * b * px) / a];
  const start = Math.atan2((py - cy) / b, (px - cx) / a);
  let way = Math.atan2((-py - cy) / b, (-px - cx) / a) - start;
  if (sweep && way < 0) way += 2 * Math.PI;
  else if (!sweep && way > 0) way -= 2 * Math.PI;
  const [midX, midY] = [cos * cx - sin * cy + (x1 + endX) / 2, sin * cx + cos * cy + (y1 + endY) / 2];
  curve(points, (t) => {
    const [x, y] = [a * Math.cos(start + way * t), b * Math.sin(start + way * t)];
    return [cos * x - sin * y + midX, sin * x + cos * y + midY];
  });
}

/** The lines of a path, each a list of points close enough to each other to measure. */
function linesOf(d: string): Point[][] {
  const lines: Point[][] = [];
  let line: Point[] = [];
  let at: Point = [0, 0];
  let start: Point = [0, 0];
  let control: Point | null = null;
  let before = '';
  for (const [, letter = '', rest = ''] of d.matchAll(/([a-z])([^a-z]*(?:e[-+]?\d[^a-z]*)*)/gi)) {
    const command = letter.toUpperCase();
    const takes = TAKES[command];
    if (takes === undefined) continue;
    const isRelative = letter !== command;
    // the two flags of an arc can stand against the number after them
    const text = command === 'A' ? rest.replace(/((?:-?[\d.]+(?:e[-+]?\d+)?[\s,]+){3})([01])[\s,]*([01])[\s,]*/gi, '$1$2 $3 ') : rest;
    const numbers = [...text.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)].map(Number);
    // one letter can stand for several of its kind: `L 1 1 2 2`
    const times = takes ? Math.max(1, Math.floor(numbers.length / takes)) : 1;
    for (let round = 0; round < times; round++) {
      const i = round * takes;
      const own = numbers.slice(i, i + takes);
      const [ox, oy] = isRelative ? at : [0, 0];
      const point = (n: number): Point => [(own[n] ?? 0) + ox, (own[n + 1] ?? 0) + oy];
      const from = at;
      if (command === 'Z') at = start;
      else if (command === 'H') at = [(own[0] ?? 0) + ox, at[1]];
      else if (command === 'V') at = [at[0], (own[0] ?? 0) + oy];
      else at = point(takes - 2);
      if (command === 'M' && round === 0) {
        line = [at];
        lines.push(line);
        start = at;
      } else if (command === 'C' || command === 'S') {
        const first: Point = command === 'C' ? point(0) : control && /[CS]/.test(before) ? [2 * from[0] - control[0], 2 * from[1] - control[1]] : from;
        const second = point(command === 'C' ? 2 : 0);
        const to = at;
        curve(line, (t) => [0, 1].map((n) => (1 - t) ** 3 * (from[n] ?? 0) + 3 * (1 - t) ** 2 * t * (first[n] ?? 0) + 3 * (1 - t) * t * t * (second[n] ?? 0) + t ** 3 * (to[n] ?? 0)) as Point);
        control = second;
      } else if (command === 'Q' || command === 'T') {
        const middle: Point = command === 'Q' ? point(0) : control && /[QT]/.test(before) ? [2 * from[0] - control[0], 2 * from[1] - control[1]] : from;
        const to = at;
        curve(line, (t) => [0, 1].map((n) => (1 - t) ** 2 * (from[n] ?? 0) + 2 * (1 - t) * t * (middle[n] ?? 0) + t * t * (to[n] ?? 0)) as Point);
        control = middle;
      } else if (command === 'A') arc(line, from, [...own.slice(0, 5), ...at]);
      else line.push(at);
      before = command;
    }
  }
  return lines;
}

/** The outline of a shape. The corners of a <rect> are taken as square. */
export function outlineOf(p: Attributes): Point[][] {
  if (typeof p['d'] === 'string') return linesOf(p['d']);
  if (typeof p['points'] === 'string' || Array.isArray(p['points'])) {
    const numbers = String(p['points']).split(/[\s,]+/).filter(Boolean).map(Number);
    const points = numbers.flatMap((x, i): Point[] => (i % 2 ? [] : [[x, numbers[i + 1] ?? 0]]));
    return [points];
  }
  if (p['x1'] !== undefined || p['x2'] !== undefined || p['y1'] !== undefined || p['y2'] !== undefined) return [[[count(p['x1']), count(p['y1'])], [count(p['x2']), count(p['y2'])]]];
  const [rx, ry] = [count(p['r'] ?? p['rx']), count(p['r'] ?? p['ry'])];
  if (p['width'] === undefined && (rx || ry)) {
    const line: Point[] = [[count(p['cx']) + rx, count(p['cy'])]];
    curve(line, (t) => [count(p['cx']) + rx * Math.cos(2 * Math.PI * t), count(p['cy']) + ry * Math.sin(2 * Math.PI * t)]);
    return [line];
  }
  const [x, y, width, height] = [count(p['x']), count(p['y']), count(p['width']), count(p['height'])];
  return [[[x, y], [x + width, y], [x + width, y + height], [x, y + height], [x, y]]];
}

export function shapeFacts(attributes: Attributes): ShapeFacts {
  const { r } = attributes;
  const lines = outlineOf(attributes);
  const points = lines.flat();
  if (!points.length) return { length: 0, box: { x: 0, y: 0, width: 0, height: 0 } };
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  let length = 0;
  for (const line of lines) line.forEach((point, i) => (length += i ? Math.hypot(point[0] - (line[i - 1]?.[0] ?? 0), point[1] - (line[i - 1]?.[1] ?? 0)) : 0));
  // a circle is known exactly
  if (r !== undefined) length = 2 * Math.PI * count(r);
  return { length, box: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y } };
}
