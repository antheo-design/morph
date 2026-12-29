import type { DOMMatrix2DInit } from './canvas-2d-types';

/** The six numbers of a 2D transform, in the order that `setTransform(a, b, c, d, e, f)` takes them. */
export type Affine = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** First `second`, then `first`: what a canvas does with a transform inside another. */
export const multiply = (first: Affine, second: Affine): Affine => [
  first[0] * second[0] + first[2] * second[1],
  first[1] * second[0] + first[3] * second[1],
  first[0] * second[2] + first[2] * second[3],
  first[1] * second[2] + first[3] * second[3],
  first[0] * second[4] + first[2] * second[5] + first[4],
  first[1] * second[4] + first[3] * second[5] + first[5],
];

/** Null when it squeezes everything into a line or a point, so that there is no way back. */
export function inverse([a, b, c, d, e, f]: Affine): Affine | null {
  const size = a * d - b * c;
  if (!size || !Number.isFinite(size)) return null;
  return [d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size];
}

export const sameMatrix = (one: Affine, other: Affine): boolean => one === other || one.every((value, i) => value === other[i]);

export const placed = ([a, b, c, d, e, f]: Affine, x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];

/** As Skia takes a matrix: row by row. */
export const rows = ([a, b, c, d, e, f]: Affine): number[] => [a, c, e, b, d, f, 0, 0, 1];

/** The numbers of what code hands over: a DOMMatrix, or an object with some of its fields. */
export const affineOf = (from: DOMMatrix2DInit | undefined): Affine => [from?.a ?? from?.m11 ?? 1, from?.b ?? from?.m12 ?? 0, from?.c ?? from?.m21 ?? 0, from?.d ?? from?.m22 ?? 1, from?.e ?? from?.m41 ?? 0, from?.f ?? from?.m42 ?? 0];

const turn = (degrees: number): Affine => {
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
};

/** The browser's DOMMatrix, for the transforms of a flat drawing. */
export class DOMMatrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;
  readonly is2D = true;

  constructor(from?: string | readonly number[]) {
    const numbers = typeof from === 'string' ? (from.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []).map(Number) : from;
    if (typeof from === 'string' && from && from !== 'none' && !/^\s*matrix(?:3d)?\(/.test(from)) throw new SyntaxError(`DOMMatrix reads "matrix(…)" on a phone, not "${from}".`);
    if (!numbers?.length) return;
    if (numbers.length !== 6 && numbers.length !== 16) throw new TypeError('DOMMatrix takes 6 numbers or 16.');
    const flat = numbers.length === 6 ? numbers : [0, 1, 4, 5, 12, 13].map((i) => numbers[i] ?? 0);
    this.put(flat as unknown as Affine);
  }

  static fromMatrix(from?: DOMMatrix2DInit): DOMMatrix {
    return new DOMMatrix(affineOf(from));
  }

  get m11(): number { return this.a; }
  set m11(value: number) { this.a = value; }
  get m12(): number { return this.b; }
  set m12(value: number) { this.b = value; }
  get m21(): number { return this.c; }
  set m21(value: number) { this.c = value; }
  get m22(): number { return this.d; }
  set m22(value: number) { this.d = value; }
  get m41(): number { return this.e; }
  set m41(value: number) { this.e = value; }
  get m42(): number { return this.f; }
  set m42(value: number) { this.f = value; }
  get isIdentity(): boolean { return sameMatrix(affineOf(this), IDENTITY); }

  private put([a, b, c, d, e, f]: Affine): this {
    return Object.assign(this, { a, b, c, d, e, f });
  }

  multiplySelf(other?: DOMMatrix2DInit): this { return this.put(multiply(affineOf(this), affineOf(other))); }
  preMultiplySelf(other?: DOMMatrix2DInit): this { return this.put(multiply(affineOf(other), affineOf(this))); }
  translateSelf(x = 0, y = 0): this { return this.put(multiply(affineOf(this), [1, 0, 0, 1, x, y])); }
  scaleSelf(x = 1, y = x, _z = 1, fromX = 0, fromY = 0): this { return this.put(multiply(affineOf(this), [x, 0, 0, y, fromX - x * fromX, fromY - y * fromY])); }
  rotateSelf(degrees = 0): this { return this.put(multiply(affineOf(this), turn(degrees))); }
  skewXSelf(degrees = 0): this { return this.put(multiply(affineOf(this), [1, 0, Math.tan((degrees * Math.PI) / 180), 1, 0, 0])); }
  skewYSelf(degrees = 0): this { return this.put(multiply(affineOf(this), [1, Math.tan((degrees * Math.PI) / 180), 0, 1, 0, 0])); }
  invertSelf(): this { return this.put(inverse(affineOf(this)) ?? [NaN, NaN, NaN, NaN, NaN, NaN]); }

  multiply(other?: DOMMatrix2DInit): DOMMatrix { return DOMMatrix.fromMatrix(this).multiplySelf(other); }
  translate(x?: number, y?: number): DOMMatrix { return DOMMatrix.fromMatrix(this).translateSelf(x, y); }
  scale(x?: number, y?: number, z?: number, fromX?: number, fromY?: number): DOMMatrix { return DOMMatrix.fromMatrix(this).scaleSelf(x, y, z, fromX, fromY); }
  rotate(degrees?: number): DOMMatrix { return DOMMatrix.fromMatrix(this).rotateSelf(degrees); }
  skewX(degrees?: number): DOMMatrix { return DOMMatrix.fromMatrix(this).skewXSelf(degrees); }
  skewY(degrees?: number): DOMMatrix { return DOMMatrix.fromMatrix(this).skewYSelf(degrees); }
  flipX(): DOMMatrix { return this.scale(-1, 1); }
  flipY(): DOMMatrix { return this.scale(1, -1); }
  inverse(): DOMMatrix { return DOMMatrix.fromMatrix(this).invertSelf(); }

  transformPoint(point?: { x?: number; y?: number }): { x: number; y: number; z: number; w: number } {
    const [x, y] = placed(affineOf(this), point?.x ?? 0, point?.y ?? 0);
    return { x, y, z: 0, w: 1 };
  }

  toString(): string {
    return `matrix(${affineOf(this).join(', ')})`;
  }
}
