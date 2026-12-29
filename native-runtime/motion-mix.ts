import type { EasingFunction } from './motion-ease';

/** What Motion can animate between: numbers, `50%`, colours, and texts that hold numbers and colours, like a shadow. */
export type MotionScalar = number | string;
export type Mixer = (progress: number) => MotionScalar;

interface Rgba {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

/** A colour, or anything else that is no number, stays as it is until the end. */
type Token = { kind: 'number'; value: number } | { kind: 'color'; value: Rgba };

export function mixNumber(from: number, to: number, progress: number): number {
  'worklet';
  return from + (to - from) * progress;
}

/** A number as it is written into a text: no more digits than show, and never `1e-7`. */
function rounded(value: number): number {
  'worklet';
  return Math.round(value * 100000) / 100000;
}

export function isColor(value: unknown): value is string {
  'worklet';
  return typeof value === 'string' && /^(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\((?:-?[\d.]+%?[,\s]+){2}-?[\d.]+%?\s*(?:[,/]\s*)?(?:\b\d+(?:\.\d+)?|\.\d+)?%?\))$/i.test(value);
}

function channelOf(p: number, q: number, turn: number): number {
  'worklet';
  const t = turn < 0 ? turn + 1 : turn > 1 ? turn - 1 : turn;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  return t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
}

export function parseColor(color: string): Rgba {
  'worklet';
  if (color.startsWith('#')) {
    const size = color.length > 5 ? 2 : 1;
    const part = (i: number): string => {
      const digits = color.substring(1 + i * size, 1 + (i + 1) * size);
      return size > 1 ? digits : digits + digits;
    };
    const alpha = part(3);
    return { red: parseInt(part(0), 16), green: parseInt(part(1), 16), blue: parseInt(part(2), 16), alpha: alpha ? parseInt(alpha, 16) / 255 : 1 };
  }
  const parts = color.match(/-?(?:\d+(?:\.\d+)?|\.\d+)%?/g) ?? [];
  const [a = 0, b = 0, c = 0] = parts.map((part) => parseFloat(part));
  const last = parts[3];
  const alpha = last === undefined ? 1 : last.endsWith('%') ? parseFloat(last) / 100 : parseFloat(last);
  if (!color.toLowerCase().startsWith('hsl')) return { red: a, green: b, blue: c, alpha };
  const [hue, saturation, lightness] = [a / 360, b / 100, c / 100];
  const q = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (turn: number): number => Math.round((saturation ? channelOf(p, q, turn) : lightness) * 255);
  return { red: channel(hue + 1 / 3), green: channel(hue), blue: channel(hue - 1 / 3), alpha };
}

function printColor({ red, green, blue, alpha }: Rgba): string {
  'worklet';
  const whole = (v: number): number => Math.round(Math.min(255, Math.max(0, v)));
  return `rgba(${whole(red)}, ${whole(green)}, ${whole(blue)}, ${rounded(Math.min(1, Math.max(0, alpha)))})`;
}

/** Colours are mixed by the light they give, not by their numbers, so that the middle of red and green is not brown. */
function mixColor(from: Rgba, to: Rgba, progress: number): Rgba {
  'worklet';
  const light = (a: number, b: number): number => {
    const squared = progress * (b * b - a * a) + a * a;
    return squared < 0 ? 0 : Math.sqrt(squared);
  };
  return { red: light(from.red, to.red), green: light(from.green, to.green), blue: light(from.blue, to.blue), alpha: mixNumber(from.alpha, to.alpha, progress) };
}

/** `0 4px 8px rgba(0, 0, 0, 0.2)` as the numbers and colours in it, and the text between them. */
function tokensOf(text: string): { tokens: Token[]; between: string[] } {
  'worklet';
  const pattern = /#[\da-f]{3,8}|(?:rgb|hsl)a?\((?:-?[\d.]+%?[,\s]+){2}-?[\d.]+%?\s*(?:[,/]\s*)?(?:\b\d+(?:\.\d+)?|\.\d+)?%?\)|-?(?:\d+(?:\.\d+)?|\.\d+)(?![a-z]*\()/gi;
  const tokens: Token[] = [];
  const between: string[] = [];
  let at = 0;
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    between.push(text.slice(at, found.index));
    tokens.push(isColor(found[0]) ? { kind: 'color', value: parseColor(found[0]) } : { kind: 'number', value: parseFloat(found[0]) });
    at = found.index + found[0].length;
  }
  between.push(text.slice(at));
  return { tokens, between };
}

function printTokens(tokens: readonly Token[], between: readonly string[]): string {
  'worklet';
  let text = between[0] ?? '';
  tokens.forEach((token, i) => {
    text += (token.kind === 'color' ? printColor(token.value) : rounded(token.value)) + (between[i + 1] ?? '');
  });
  return text;
}

/** Whether a value can move at all: `auto`, `none` and names cannot. */
export function isAnimatable(value: MotionScalar): boolean {
  'worklet';
  return typeof value === 'number' || value === '0' || (tokensOf(value).tokens.length > 0 && !value.startsWith('url('));
}

/** The value of the same shape with nothing to see: `0%` for `50%`, a shadow of no size and no colour for a shadow. */
export function emptyLike(value: MotionScalar): MotionScalar {
  'worklet';
  if (typeof value === 'number') return 0;
  const { tokens, between } = tokensOf(value);
  const isFilter = /^[a-z-]+\(/i.test(value) && !isColor(value);
  return printTokens(
    tokens.map((token, i): Token => {
      if (token.kind === 'color') return { kind: 'color', value: { ...token.value, alpha: 0 } };
      // no brightness is 1, not 0
      const isWhole = isFilter && /(?:brightness|contrast|saturate|opacity)\($/.test(between[i] ?? '');
      return { kind: 'number', value: isWhole ? ((between[i + 1] ?? '').startsWith('%') ? 100 : 1) : 0 };
    }),
    between,
  );
}

/** The way from one value to another. What cannot be mixed is the first one until it moves, and then the second. */
export function mix(from: MotionScalar, to: MotionScalar): Mixer {
  'worklet';
  const atOnce: Mixer = (progress) => (progress > 0 ? to : from);
  if (typeof from === 'number') return typeof to === 'number' ? (progress) => mixNumber(from, to, progress) : atOnce;
  if (typeof to === 'number') return atOnce;
  const unit = /^(-?(?:\d+(?:\.\d*)?|\.\d+))([a-z%]*)$/i;
  const [a, b] = [unit.exec(from), unit.exec(to)];
  if (a && b && a[2] === b[2]) return (progress) => `${rounded(mixNumber(parseFloat(a[1] ?? ''), parseFloat(b[1] ?? ''), progress))}${b[2] ?? ''}`;
  if (isColor(from) || isColor(to)) {
    if (!isColor(from) || !isColor(to)) return atOnce;
    const [first, last] = [parseColor(from), parseColor(to)];
    return (progress) => printColor(mixColor(first, last, progress));
  }
  if (from === 'none' || from === 'hidden' || to === 'none' || to === 'hidden') {
    const hidesFirst = from === 'none' || from === 'hidden';
    return (progress) => (hidesFirst ? (progress <= 0 ? from : to) : progress >= 1 ? to : from);
  }
  const [start, end] = [tokensOf(from), tokensOf(to)];
  const count = (tokens: readonly Token[], kind: Token['kind']): number => tokens.filter((token) => token.kind === kind).length;
  if (count(start.tokens, 'color') !== count(end.tokens, 'color') || count(start.tokens, 'number') < count(end.tokens, 'number')) return atOnce;
  // each goes with the one of its kind at its place, whatever order the two texts have them in
  const next = { number: 0, color: 0 };
  const pairs = end.tokens.map((token): [Token, Token] => {
    const partner = start.tokens.filter((other) => other.kind === token.kind)[next[token.kind]++];
    return [partner ?? token, token];
  });
  return (progress) =>
    printTokens(
      pairs.map(([first, last]): Token => {
        if (first.kind === 'color' && last.kind === 'color') return { kind: 'color', value: mixColor(first.value, last.value, progress) };
        return first.kind === 'number' && last.kind === 'number' ? { kind: 'number', value: mixNumber(first.value, last.value, progress) } : last;
      }),
      end.between,
    );
}

export interface InterpolateOptions {
  /** stays at its ends outside the range (the default), or goes on */
  clamp?: boolean;
  ease?: EasingFunction | readonly EasingFunction[];
}

/** The value of `output` that stands where `value` stands in `input`. */
export function interpolate(input: readonly number[], output: readonly MotionScalar[], options: InterpolateOptions = {}): (value: number) => MotionScalar {
  'worklet';
  const { clamp = true, ease } = options;
  const count = Math.min(input.length, output.length);
  const first = output[0] ?? 0;
  if (count < 2) return () => first;
  const isDown = (input[0] ?? 0) > (input[count - 1] ?? 0);
  const at = isDown ? [...input].reverse() : [...input];
  const values = isDown ? [...output].reverse() : [...output];
  if (count === 2 && values[0] === values[1]) return () => first;
  const mixers = values.slice(1).map((value, i): Mixer => {
    const mixer = mix(values[i] ?? 0, value);
    const easing = typeof ease === 'function' ? ease : ease?.[i];
    return easing ? (progress) => mixer(easing(progress)) : mixer;
  });
  const [low = 0, high = 0] = [at[0], at[count - 1]];
  return (given) => {
    const value = clamp ? Math.min(high, Math.max(low, given)) : given;
    if (at[0] === at[1] && value < low) return values[0] ?? first;
    let i = 0;
    while (i < count - 2 && value >= (at[i + 1] ?? 0)) i++;
    const [start = 0, end = 0] = [at[i], at[i + 1]];
    return mixers[i]?.(end === start ? 1 : (value - start) / (end - start)) ?? first;
  };
}
