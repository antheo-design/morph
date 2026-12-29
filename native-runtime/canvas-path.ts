import { FillType, Skia, type SkPath, type SkPathBuilder } from '@shopify/react-native-skia';
import type { CanvasFillRule, CanvasPath, DOMMatrix2DInit, DOMPointInit } from './canvas-2d-types';
import { affineOf, IDENTITY, inverse, multiply, placed, rows, sameMatrix, type Affine } from './canvas-matrix';

const finite = (...values: number[]): boolean => values.every(Number.isFinite);
const TURN = Math.PI * 2;

/**
 * The shape a canvas is building. Each point stands where the transform was when it was added, whatever the transform is
 * when the shape is drawn: that is how a stretched circle gets a line of even width. While there was one transform only,
 * the points are kept as they were written; with a second one they are kept as places on the canvas.
 */
export class Shape implements CanvasPath {
  private readonly builder: SkPathBuilder = Skia.PathBuilder.Make();
  /** the transform that the kept points are still to go through */
  private kept: Affine = IDENTITY;
  /** the transform that new points are given in */
  private given: Affine = IDENTITY;
  /** from new points to kept ones; null where they are the same */
  private to: Affine | null = null;
  private last: [number, number] | null = null;
  private first: [number, number] = [0, 0];
  private closed = false;
  private built: SkPath | null = null;

  /** Empties it, for `beginPath()`. */
  reset(): void {
    this.builder.reset();
    this.last = null;
    this.closed = false;
    this.built = null;
    this.kept = this.given;
    this.to = null;
  }

  /** The transform that the next points are given in. */
  under(given: Affine): void {
    if (given === this.given) return;
    this.given = given;
    if (!this.last) this.kept = given;
    else if (!sameMatrix(this.kept, given) && !sameMatrix(this.kept, IDENTITY)) {
      this.builder.transform(Skia.Matrix(rows(this.kept)));
      this.last = placed(this.kept, ...this.last);
      this.first = placed(this.kept, ...this.first);
      this.kept = IDENTITY;
      this.built = null;
    }
    this.to = sameMatrix(this.kept, given) ? null : given;
  }

  /** The shape in the measure of `given`, which is null where that has no way back. */
  path(given: Affine, rule: CanvasFillRule = 'nonzero'): SkPath | null {
    let path = (this.built ??= this.builder.build());
    if (!sameMatrix(this.kept, given)) {
      const back = inverse(given);
      if (!back) return null;
      path = Skia.PathBuilder.Make().addPath(path, Skia.Matrix(rows(multiply(back, this.kept)))).build();
    }
    return rule === 'evenodd' ? Skia.PathBuilder.Make().addPath(path).setFillType(FillType.EvenOdd).build() : path;
  }

  private at(x: number, y: number): [number, number] {
    return this.to ? placed(this.to, x, y) : [x, y];
  }

  /** Where the pen is, in the measure of new points. */
  private pen(): [number, number] {
    const [x, y] = this.last ?? [0, 0];
    const back = this.to && inverse(this.to);
    return back ? placed(back, x, y) : [x, y];
  }

  /** A line needs a place to begin: the last one, the start of the closed shape before it, or its own first point. */
  private begin(x: number, y: number): void {
    if (!this.last) this.moveTo(x, y);
    else if (this.closed) {
      this.builder.moveTo(...this.first);
      this.closed = false;
    }
    this.built = null;
  }

  moveTo(x: number, y: number): void {
    if (!finite(x, y)) return;
    const point = this.at(x, y);
    this.builder.moveTo(...point);
    this.last = this.first = point;
    this.closed = false;
    this.built = null;
  }

  lineTo(x: number, y: number): void {
    if (!finite(x, y)) return;
    if (!this.last) return this.moveTo(x, y);
    this.begin(x, y);
    this.last = this.at(x, y);
    this.builder.lineTo(...this.last);
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    if (!finite(cpx, cpy, x, y)) return;
    this.begin(cpx, cpy);
    this.last = this.at(x, y);
    this.builder.quadTo(...this.at(cpx, cpy), ...this.last);
  }

  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void {
    if (!finite(cp1x, cp1y, cp2x, cp2y, x, y)) return;
    this.begin(cp1x, cp1y);
    this.last = this.at(x, y);
    this.builder.cubicTo(...this.at(cp1x, cp1y), ...this.at(cp2x, cp2y), ...this.last);
  }

  /** A piece of an ellipse, exactly, which stays one under any transform. */
  private conicTo(cpx: number, cpy: number, x: number, y: number, weight: number): void {
    this.last = this.at(x, y);
    this.builder.conicTo(...this.at(cpx, cpy), ...this.last, weight);
  }

  closePath(): void {
    if (!this.last || this.closed) return;
    this.builder.close();
    this.last = this.first;
    this.closed = true;
    this.built = null;
  }

  rect(x: number, y: number, width: number, height: number): void {
    if (!finite(x, y, width, height)) return;
    this.moveTo(x, y);
    this.lineTo(x + width, y);
    this.lineTo(x + width, y + height);
    this.lineTo(x, y + height);
    this.closePath();
  }

  roundRect(x: number, y: number, width: number, height: number, radii: number | DOMPointInit | readonly (number | DOMPointInit)[] = 0): void {
    if (!finite(x, y, width, height)) return;
    const given = (Array.isArray(radii) ? radii : [radii]) as readonly (number | DOMPointInit)[];
    if (given.length < 1 || given.length > 4) throw new RangeError(`roundRect takes one to four corners, not ${given.length}.`);
    const corners = given.map((radius) => (typeof radius === 'number' ? { x: radius, y: radius } : { x: radius.x ?? 0, y: radius.y ?? 0 }));
    if (corners.some((corner) => corner.x < 0 || corner.y < 0)) throw new RangeError('A corner of roundRect cannot be less than nothing.');
    const [a = { x: 0, y: 0 }, b = a, c = a, d = b] = corners;
    // corners that do not fit are all made smaller by the same share
    const wide = Math.abs(width);
    const high = Math.abs(height);
    const share = Math.min(1, wide / (a.x + b.x || 1e-9), high / (b.y + c.y || 1e-9), wide / (c.x + d.x || 1e-9), high / (d.y + a.y || 1e-9));
    const sx = Math.sign(width) * share;
    const sy = Math.sign(height) * share;
    const right = x + width;
    const bottom = y + height;
    this.moveTo(x + a.x * sx, y);
    this.lineTo(right - b.x * sx, y);
    this.conicTo(right, y, right, y + b.y * sy, Math.SQRT1_2);
    this.lineTo(right, bottom - c.y * sy);
    this.conicTo(right, bottom, right - c.x * sx, bottom, Math.SQRT1_2);
    this.lineTo(x + d.x * sx, bottom);
    this.conicTo(x, bottom, x, bottom - d.y * sy, Math.SQRT1_2);
    this.lineTo(x, y + a.y * sy);
    this.conicTo(x, y, x + a.x * sx, y, Math.SQRT1_2);
    this.closePath();
    // the next line begins at the corner of the box, not at the end of its round corner
    this.moveTo(x, y);
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise = false): void {
    this.ellipse(x, y, radius, radius, 0, startAngle, endAngle, counterclockwise);
  }

  ellipse(x: number, y: number, radiusX: number, radiusY: number, rotation: number, startAngle: number, endAngle: number, counterclockwise = false): void {
    if (!finite(x, y, radiusX, radiusY, rotation, startAngle, endAngle)) return;
    if (radiusX < 0 || radiusY < 0) throw new RangeError('The radius of an arc cannot be less than nothing.');
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const on = (angle: number, reach = 1): [number, number] => {
      const u = Math.cos(angle) * radiusX * reach;
      const v = Math.sin(angle) * radiusY * reach;
      return [x + u * cos - v * sin, y + u * sin + v * cos];
    };
    this.lineTo(...on(startAngle));
    const sweep = sweepOf(startAngle, endAngle, counterclockwise);
    const parts = Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9);
    const half = sweep / parts / 2;
    for (let i = 0; i < parts; i += 1) {
      const from = startAngle + half * 2 * i;
      this.conicTo(...on(from + half, 1 / Math.cos(half)), ...on(from + half * 2), Math.cos(half));
    }
  }

  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void {
    if (!finite(x1, y1, x2, y2, radius)) return;
    if (radius < 0) throw new RangeError('The radius of an arc cannot be less than nothing.');
    this.begin(x1, y1);
    const [x0, y0] = this.pen();
    const [ux, uy, before] = towards(x0 - x1, y0 - y1);
    const [vx, vy, after] = towards(x2 - x1, y2 - y1);
    const cos = ux * vx + uy * vy;
    const across = ux * vy - uy * vx;
    if (!before || !after || !radius || Math.abs(across) < 1e-6) return this.lineTo(x1, y1);
    // half the angle between the two lines: how far from their crossing the arc touches them
    const half = Math.atan2(Math.abs(across), cos) / 2;
    const reach = radius / Math.tan(half);
    this.lineTo(x1 + ux * reach, y1 + uy * reach);
    this.conicTo(x1, y1, x1 + vx * reach, y1 + vy * reach, Math.sin(half));
  }

  addPath(path: Shape, transform?: DOMMatrix2DInit): void {
    if (!path.last) return;
    const through = multiply(affineOf(transform), path.kept);
    this.builder.addPath(path.path(path.kept) ?? Skia.Path.Make(), Skia.Matrix(rows(through)));
    this.last = placed(through, ...path.last);
    this.first = placed(through, ...path.first);
    this.closed = path.closed;
    this.built = null;
  }

  /** Adds what the `d` of an SVG path draws; a `d` that cannot be read draws nothing. */
  protected addSvg(d: string): void {
    const path = Skia.Path.MakeFromSVGString(d);
    if (!path || path.isEmpty()) return;
    this.builder.addPath(path);
    const { x, y } = path.getLastPt();
    this.last = this.first = [x, y];
    this.closed = /z\s*$/i.test(d);
  }
}

/** How far an arc goes round: a whole turn at most, in the direction asked for. */
function sweepOf(start: number, end: number, back: boolean): number {
  const way = back ? start - end : end - start;
  if (way >= TURN) return back ? -TURN : TURN;
  const round = ((way % TURN) + TURN) % TURN;
  return back ? -round : round;
}

function towards(x: number, y: number): [number, number, number] {
  const length = Math.hypot(x, y);
  return length ? [x / length, y / length, length] : [0, 0, 0];
}

/** The browser's Path2D. */
export class Path2D extends Shape {
  constructor(from?: Path2D | string) {
    super();
    if (typeof from === 'string') this.addSvg(from);
    else if (from) this.addPath(from);
  }
}
