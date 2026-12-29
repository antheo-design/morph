import { BlendMode, FilterMode, MipmapMode, Skia, TileMode, type SkColor, type SkImage, type SkImageFilter, type SkShader } from '@shopify/react-native-skia';
import { processColor } from 'react-native';
import type { CanvasGradient, CanvasPattern, DOMMatrix2DInit, GlobalCompositeOperation } from './canvas-2d-types';
import { affineOf, rows } from './canvas-matrix';

const known = new Map<string, SkColor | null>();

/** A CSS colour as Skia has it; null for what is not one, which a canvas takes no notice of. */
export function colorOf(css: string): SkColor | null {
  const found = known.get(css);
  if (found !== undefined) return found;
  // code that writes a colour for every dot of every frame would fill the memory
  if (known.size > 1000) known.clear();
  const color = okColor(css) ?? plainColor(css);
  known.set(css, color);
  return color;
}

function plainColor(css: string): SkColor | null {
  const color = processColor(/^currentcolor$/i.test(css.trim()) ? 'black' : css.trim());
  if (typeof color !== 'number') return null;
  const bits = color >>> 0;
  return Float32Array.of(((bits >>> 16) & 255) / 255, ((bits >>> 8) & 255) / 255, (bits & 255) / 255, (bits >>> 24) / 255);
}

/** `oklch(L C H / A)` and `oklab(L a b / A)`, which React Native does not read. */
function okColor(css: string): SkColor | null {
  const read = /^\s*ok(lch|lab)\(([^)]*)\)\s*$/i.exec(css);
  const parts = read?.[2]?.trim().split(/[\s,/]+/) ?? [];
  if (!read || parts.length < 3 || parts.length > 4) return null;
  const value = (i: number, whole: number): number => (parts[i] === 'none' ? 0 : parseFloat(parts[i] ?? '1') * (parts[i]?.endsWith('%') ? whole / 100 : 1));
  const light = value(0, 1);
  const polar = read[1]?.toLowerCase() === 'lch';
  const angle = polar ? (value(2, 360) * (parts[2]?.endsWith('turn') ? 360 : parts[2]?.endsWith('rad') ? 180 / Math.PI : 1) * Math.PI) / 180 : 0;
  const a = polar ? value(1, 0.4) * Math.cos(angle) : value(1, 0.4);
  const b = polar ? value(1, 0.4) * Math.sin(angle) : value(2, 0.4);
  if (![light, a, b].every(Number.isFinite)) return null;
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  const [red = 0, green = 0, blue = 0] = linear.map((c) => Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
  return Float32Array.of(red, green, blue, Math.min(1, Math.max(0, parts.length === 4 ? value(3, 1) : 1)));
}

/** How a canvas says a colour back: `#rrggbb`, or `rgba(r, g, b, a)` where it lets something through. */
export function written(color: SkColor): string {
  const [red, green, blue] = [0, 1, 2].map((i) => Math.round((color[i] ?? 0) * 255)) as [number, number, number];
  const alpha = color[3] ?? 1;
  if (alpha === 1) return `#${[red, green, blue].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  return `rgba(${red}, ${green}, ${blue}, ${Number(alpha.toFixed(3))})`;
}

/** What fills a shape and is not one colour: null while it has nothing to show, so that nothing is drawn. */
export interface Shading {
  shader(smooth: boolean): SkShader | null;
}
export const isShading = (value: object): value is Shading => 'shader' in value;

export type Line = { kind: 'linear'; x0: number; y0: number; x1: number; y1: number } | { kind: 'radial'; x0: number; y0: number; r0: number; x1: number; y1: number; r1: number } | { kind: 'conic'; angle: number; x: number; y: number };

export class Gradient implements CanvasGradient, Shading {
  private stops: { at: number; color: SkColor }[] = [];
  private made: SkShader | null = null;

  constructor(private readonly line: Line) {}

  addColorStop(offset: number, css: string): void {
    if (!(offset >= 0 && offset <= 1)) throw new RangeError(`A colour of a gradient stands between 0 and 1, not at ${offset}.`);
    const color = colorOf(css);
    if (!color) throw new SyntaxError(`"${css}" is not a colour.`);
    this.stops.push({ at: offset, color });
    this.made = null;
  }

  shader(): SkShader | null {
    if (this.made || !this.stops.length) return this.made;
    const { line } = this;
    // colours at the same place keep the order they were added in
    const stops = [...this.stops].sort((one, other) => one.at - other.at);
    if (stops.length === 1) stops.push(...stops);
    const colors = stops.map((stop) => stop.color);
    const at = stops.map((stop) => stop.at);
    if (line.kind === 'linear') {
      if (line.x0 === line.x1 && line.y0 === line.y1) return null;
      this.made = Skia.Shader.MakeLinearGradient({ x: line.x0, y: line.y0 }, { x: line.x1, y: line.y1 }, colors, at, TileMode.Clamp);
    } else if (line.kind === 'radial') {
      if (line.x0 === line.x1 && line.y0 === line.y1 && line.r0 === line.r1) return null;
      this.made = Skia.Shader.MakeTwoPointConicalGradient({ x: line.x0, y: line.y0 }, line.r0, { x: line.x1, y: line.y1 }, line.r1, colors, at, TileMode.Clamp);
    } else {
      const { angle, x, y } = line;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      this.made = Skia.Shader.MakeSweepGradient(x, y, colors, at, TileMode.Clamp, Skia.Matrix(rows([cos, sin, -sin, cos, x - x * cos + y * sin, y - x * sin - y * cos])));
    }
    return this.made;
  }
}

export class Pattern implements CanvasPattern, Shading {
  private matrix: number[] = rows([1, 0, 0, 1, 0, 0]);

  constructor(
    private readonly image: SkImage,
    private readonly repeat: string,
  ) {}

  setTransform(transform?: DOMMatrix2DInit): void {
    this.matrix = rows(affineOf(transform));
  }

  shader(smooth: boolean): SkShader {
    const side = (along: string): TileMode => (this.repeat === 'repeat' || this.repeat === along ? TileMode.Repeat : TileMode.Decal);
    return this.image.makeShaderOptions(side('repeat-x'), side('repeat-y'), smooth ? FilterMode.Linear : FilterMode.Nearest, MipmapMode.None, Skia.Matrix(this.matrix));
  }
}

export const BLENDS: Readonly<Record<GlobalCompositeOperation, BlendMode>> = {
  'source-over': BlendMode.SrcOver,
  'source-in': BlendMode.SrcIn,
  'source-out': BlendMode.SrcOut,
  'source-atop': BlendMode.SrcATop,
  'destination-over': BlendMode.DstOver,
  'destination-in': BlendMode.DstIn,
  'destination-out': BlendMode.DstOut,
  'destination-atop': BlendMode.DstATop,
  lighter: BlendMode.Plus,
  copy: BlendMode.Src,
  xor: BlendMode.Xor,
  multiply: BlendMode.Multiply,
  screen: BlendMode.Screen,
  overlay: BlendMode.Overlay,
  darken: BlendMode.Darken,
  lighten: BlendMode.Lighten,
  'color-dodge': BlendMode.ColorDodge,
  'color-burn': BlendMode.ColorBurn,
  'hard-light': BlendMode.HardLight,
  'soft-light': BlendMode.SoftLight,
  difference: BlendMode.Difference,
  exclusion: BlendMode.Exclusion,
  hue: BlendMode.Hue,
  saturation: BlendMode.Saturation,
  color: BlendMode.Color,
  luminosity: BlendMode.Luminosity,
};

/** The ones that also change the canvas where the shape is not: they take away what is around it. */
export const EVERYWHERE = new Set<GlobalCompositeOperation>(['source-in', 'source-out', 'destination-in', 'destination-atop', 'copy']);

const grey = [0.2126, 0.7152, 0.0722] as const;
/** Towards the grey of a colour (0) or away from it (above 1), as CSS counts saturation. */
const saturated = (s: number): number[] => [0, 1, 2].flatMap((row) => [...grey.map((part, i) => part * (1 - s) + (i === row ? s : 0)), 0, 0]).concat([0, 0, 0, 1, 0]);
const scaled = (by: number, plus = 0): number[] => [by, 0, 0, 0, plus, 0, by, 0, 0, plus, 0, 0, by, 0, plus, 0, 0, 0, 1, 0];

/** `hue-rotate()` of the filter specification, which turns colours around its own greys. */
function turned(degrees: number): number[] {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const base = [0.213, 0.715, 0.072, 0.213, 0.715, 0.072, 0.213, 0.715, 0.072];
  const forCos = [0.787, -0.715, -0.072, -0.213, 0.285, -0.072, -0.213, -0.715, 0.928];
  const forSin = [-0.213, -0.715, 0.928, 0.143, 0.14, -0.283, -0.787, 0.715, 0.072];
  const m = base.map((value, i) => value + cos * (forCos[i] ?? 0) + sin * (forSin[i] ?? 0));
  return [0, 1, 2].flatMap((row) => [...m.slice(row * 3, row * 3 + 3), 0, 0]).concat([0, 0, 0, 1, 0]);
}

function browned(by: number): number[] {
  const full = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
  return [0, 1, 2].flatMap((row) => [...full.slice(row * 3, row * 3 + 3).map((value, i) => value * by + (i === row ? 1 - by : 0)), 0, 0]).concat([0, 0, 0, 1, 0]);
}

/** A CSS `filter` as Skia has it. Undefined for what is not one: a canvas then keeps the filter it had. */
export function filterOf(css: string): SkImageFilter | null | undefined {
  if (/^\s*(?:none)?\s*$/.test(css)) return null;
  let filter: SkImageFilter | null = null;
  const rest = css.replace(/([\w-]+)\(((?:[^()]|\([^()]*\))*)\)/g, (all, name: string, inside: string) => {
    const next = filterStep(name, inside.trim(), filter);
    if (next === undefined) return all;
    filter = next;
    return '';
  });
  return rest.trim() ? undefined : filter;
}

function filterStep(name: string, inside: string, input: SkImageFilter | null): SkImageFilter | null | undefined {
  const amount = inside === '' ? 1 : parseFloat(inside) / (inside.endsWith('%') ? 100 : 1);
  const colors = (matrix: number[]): SkImageFilter => Skia.ImageFilter.MakeColorFilter(Skia.ColorFilter.MakeMatrix(matrix), input);
  if (name === 'drop-shadow') {
    const color = /(?:[a-z-]+\([^)]*\)|#\w+|\b[a-z]+\b(?!\())\s*$/i.exec(inside) ?? /^(?:[a-z-]+\([^)]*\)|#\w+|[a-z]+)/i.exec(inside);
    const [x = 0, y = 0, blur = 0] = inside.replace(color?.[0] ?? '', '').trim().split(/\s+/).map(parseFloat);
    return Skia.ImageFilter.MakeDropShadow(x, y, blur, blur, (color && colorOf(color[0])) ?? Float32Array.of(0, 0, 0, 1), input);
  }
  if (Number.isNaN(amount)) return undefined;
  if (name === 'blur') return amount ? Skia.ImageFilter.MakeBlur(amount, amount, TileMode.Decal, input) : input;
  if (name === 'brightness') return colors(scaled(amount));
  if (name === 'contrast') return colors(scaled(amount, (1 - amount) / 2));
  if (name === 'saturate') return colors(saturated(amount));
  if (name === 'grayscale') return colors(saturated(1 - Math.min(1, amount)));
  if (name === 'sepia') return colors(browned(Math.min(1, amount)));
  if (name === 'invert') return colors(scaled(1 - 2 * Math.min(1, amount), Math.min(1, amount)));
  if (name === 'opacity') return colors([1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, Math.min(1, amount), 0]);
  if (name === 'hue-rotate') return colors(turned(amount * (inside.endsWith('turn') ? 360 : inside.endsWith('rad') ? 180 / Math.PI : 1)));
  return undefined;
}
