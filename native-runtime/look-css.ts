import { Dimensions, Platform, processColor, type TextStyle } from 'react-native';
import { stepsOf, type Step } from './element-style';
import { towards } from './look-depth';

/** A value of CSS as the app puts it together: `0 4px ${blur}px ${colour}`. */
export type Css = string | number | null | undefined;

/** The parts of a value between commas, slashes or spaces, brackets and quotes kept whole. */
export function parts(text: string, at: ',' | '/' | ' '): string[] {
  const out = [''];
  let depth = 0;
  let quote = '';
  let last = '';
  for (const c of text.trim()) {
    // the address of a picture may have anything between its quotes
    const isQuoted = quote !== '';
    if (last !== '\\' && (isQuoted ? c === quote : c === '"' || c === "'")) quote = isQuoted ? '' : c;
    last = last === '\\' ? '' : c;
    if (isQuoted) {
      out[out.length - 1] += c;
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth === 0 && (at === ' ' ? /\s/.test(c) : c === at)) out.push('');
    else out[out.length - 1] += c;
    // a bracket ends a word: `translate(4px)rotate(2deg)` is two
    if (depth === 0 && c === ')' && at === ' ') out.push('');
  }
  return out.map((part) => part.trim()).filter(Boolean);
}

/** `blur(4px)` as its name and what is in the brackets; null for anything else. */
function called(text: string): { name: string; inside: string } | null {
  const [, name, inside] = /^([a-z][\w-]*|)\((.*)\)$/is.exec(text.trim()) ?? [];
  return name === undefined || inside === undefined ? null : { name: name.toLowerCase(), inside };
}

interface Amount {
  value: number;
  unit: '' | 'px' | '%' | 'deg' | 'ms';
}

const UNITS: { readonly [unit: string]: readonly [number, Amount['unit']] } = {
  '': [1, ''], '%': [1, '%'], px: [1, 'px'], rem: [16, 'px'], in: [96, 'px'], cm: [96 / 2.54, 'px'], mm: [96 / 25.4, 'px'], pt: [96 / 72, 'px'], pc: [16, 'px'],
  ms: [1, 'ms'], s: [1000, 'ms'], deg: [1, 'deg'], turn: [360, 'deg'], rad: [180 / Math.PI, 'deg'], grad: [0.9, 'deg'],
};

function amountOf(value: number, unit: string): Amount | null {
  const known = UNITS[unit];
  if (known) return { value: value * known[0], unit: known[1] };
  const [, side] = /^[sld]?(vw|vh|vmin|vmax)$/.exec(unit) ?? [];
  if (!side) return null;
  const { width, height } = Dimensions.get('window');
  return { value: (value * { vw: width, vh: height, vmin: Math.min(width, height), vmax: Math.max(width, height) }[side as 'vw']) / 100, unit: 'px' };
}

const CONSTANTS: Readonly<Record<string, number>> = { infinity: Infinity, pi: Math.PI, e: Math.E };

/** A number, or a sum of numbers in brackets. Null for what is none, and for a share with points added: a phone lays out one or the other. */
export function amount(text: string): Amount | null {
  const [, number, unit = ''] = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]*)$/i.exec(text.trim()) ?? [];
  if (number !== undefined) return amountOf(Number(number), unit.toLowerCase());
  const [, minus, name = ''] = /^(-?)(infinity|pi|e)$/i.exec(text.trim()) ?? [];
  if (name) return { value: (CONSTANTS[name.toLowerCase()] ?? 0) * (minus ? -1 : 1), unit: '' };
  const call = called(text);
  if (!call) return null;
  const given = parts(call.inside, ',').map(sum);
  const [first] = given;
  if (!first || given.some((one) => one === null || one.unit !== first.unit)) return null;
  const values = given.map((one) => one?.value ?? 0);
  if (call.name === '' || call.name === 'calc') return first;
  if (call.name === 'min' || call.name === 'max') return { ...first, value: Math[call.name](...values) };
  if (call.name === 'clamp' && values.length === 3) return { ...first, value: Math.max(values[0] ?? 0, Math.min(values[1] ?? 0, values[2] ?? 0)) };
  const [value = 0, step = 1] = values;
  if (call.name === 'abs') return { ...first, value: Math.abs(value) };
  if (call.name === 'sign') return { value: Math.sign(value), unit: '' };
  if (call.name === 'round' && step && values.length <= 2) return { ...first, value: Math.round(value / step) * step };
  return null;
}

/** `2 * (10px + 1rem) / 3`, products first. CSS wants spaces around + and -, so a sign that touches a number is its own. */
function sum(text: string): Amount | null {
  const list = parts(text.replace(/([*/])(?![^(]*\))/g, ' $1 '), ' ');
  const terms: Amount[] = [];
  let sign = 1;
  let operator = '';
  for (const word of list) {
    if (/^[-+*/]$/.test(word)) {
      if (word === '-' || word === '+') sign = word === '-' ? -1 : 1;
      operator = word;
      continue;
    }
    const next = amount(word);
    if (!next) return null;
    const last = terms[terms.length - 1];
    if (last && (operator === '*' || operator === '/')) {
      if (operator === '/' ? next.unit !== '' || next.value === 0 : next.unit !== '' && last.unit !== '') return null;
      terms[terms.length - 1] = { value: operator === '*' ? (last.value && next.value && last.value * next.value) : last.value / next.value, unit: last.unit || next.unit };
    } else if (last && !operator) return null;
    else terms.push({ ...next, value: next.value * sign });
    operator = '';
    sign = 1;
  }
  const [unit = ''] = terms.filter((term) => term.value !== 0).map((term) => term.unit);
  if (!terms.length || terms.some((term) => term.value !== 0 && term.unit !== unit)) return null;
  return { value: terms.reduce((total, term) => total + term.value, 0), unit: terms.length === 1 ? (terms[0]?.unit ?? unit) : unit };
}

const round = (value: number, places = 4): number => Number(value.toFixed(places)) + 0;
const points = (value: number): string => `${round(value)}px`;

type Colour = readonly [red: number, green: number, blue: number, alpha: number];
type Triple = readonly [number, number, number];

const linear = (c: number): number => Math.sign(c) * (Math.abs(c) <= 0.04045 ? Math.abs(c) / 12.92 : ((Math.abs(c) + 0.055) / 1.055) ** 2.4);
const gamma = (c: number): number => Math.sign(c) * (Math.abs(c) <= 0.0031308 ? Math.abs(c) * 12.92 : 1.055 * Math.abs(c) ** (1 / 2.4) - 0.055);
const each = ([a, b, c]: Triple, change: (value: number) => number): Triple => [change(a), change(b), change(c)];
const times = (m: readonly [Triple, Triple, Triple], [x, y, z]: Triple): Triple => [m[0][0] * x + m[0][1] * y + m[0][2] * z, m[1][0] * x + m[1][1] * y + m[1][2] * z, m[2][0] * x + m[2][1] * y + m[2][2] * z];

const toOklab = (rgb: Triple): Triple =>
  times([[0.210454268309314, 0.7936177747023054, -0.0040720430116193], [1.9779985324311684, -2.4285922420485799, 0.450593709617411], [0.0259040424655478, 0.7827717124575296, -0.8086757549230774]],
    each(times([[0.412221469471, 0.536332537262, 0.051445993268], [0.211903495818, 0.680699550645, 0.107396953537], [0.08830245919, 0.281718839136, 0.629978701674]], each(rgb, linear)), Math.cbrt));
const fromOklab = (lab: Triple): Triple =>
  each(times([[4.076741636076, -3.307711539258, 0.230969903182], [-1.268437973285, 2.609757349288, -0.341319376003], [-0.004196076139, -0.703418617936, 1.707614694075]],
    each(times([[1, 0.3963377773761749, 0.2158037573099136], [1, -0.1055613458156586, -0.0638541728258133], [1, -0.0894841775298119, -1.2914855480194092]], lab), (x) => x ** 3)), gamma);

function toHue([r, g, b]: Triple): { hue: number; high: number; low: number } {
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = high - low;
  return { hue: d < 1e-9 ? NaN : high === r ? (((g - b) / d + 6) % 6) * 60 : high === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60, high, low };
}
const fromHsl = ([h, s, l]: Triple): Triple => {
  const at = (n: number): number => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [at(0), at(8), at(4)];
};

interface Space {
  to: (rgb: Triple) => Triple;
  from: (own: Triple) => Triple;
  /** the place of the angle among its three numbers */
  hue?: 0 | 2;
  /** what 100% of each of them is */
  full: Triple;
  /** the letters `from` has for them, and what 1 of a plain number is worth */
  letters: string;
  plain: Triple;
}

/** The spaces colours are written and mixed in, as CSS Color 4 has them. */
const SPACES: { readonly [name: string]: Space } = {
  srgb: { to: (c) => c, from: (c) => c, full: [1, 1, 1], letters: 'rgb', plain: [1, 1, 1] },
  'srgb-linear': { to: (c) => each(c, linear), from: (c) => each(c, gamma), full: [1, 1, 1], letters: 'rgb', plain: [1, 1, 1] },
  hsl: {
    to: (c) => {
      const { hue, high, low } = toHue(c);
      const l = (high + low) / 2;
      return [hue, high === low ? 0 : (high - l) / Math.min(l, 1 - l), l];
    },
    from: fromHsl, hue: 0, full: [360, 1, 1], letters: 'hsl', plain: [1, 0.01, 0.01],
  },
  hwb: {
    to: (c) => {
      const { hue, high, low } = toHue(c);
      return [hue, low, 1 - high];
    },
    from: ([h, w, b]) => (w + b >= 1 ? each([1, 1, 1], () => w / (w + b)) : each(fromHsl([h, 1, 0.5]), (x) => x * (1 - w - b) + w)),
    hue: 0, full: [360, 1, 1], letters: 'hwb', plain: [1, 0.01, 0.01],
  },
  oklab: { to: toOklab, from: fromOklab, full: [1, 0.4, 0.4], letters: 'lab', plain: [1, 1, 1] },
  oklch: {
    to: (c) => {
      const [l, a, b] = toOklab(c);
      const chroma = Math.hypot(a, b);
      return [l, chroma, chroma < 1e-6 ? NaN : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
    },
    from: ([l, c, h]) => fromOklab([l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]),
    hue: 2, full: [1, 0.4, 360], letters: 'lch', plain: [1, 1, 1],
  },
};
const RGB: Space = { ...(SPACES['srgb'] as Space), plain: [1 / 255, 1 / 255, 1 / 255] };

const zero = (value: number): number => (Number.isNaN(value) ? 0 : value);
const within = (value: number): number => Math.min(1, Math.max(0, value));

/** A colour CSS knows and React Native may not. Null for what is none. */
function read(text: string): Colour | null {
  const call = called(text);
  if (call?.name === 'color-mix') return mixed(call.inside);
  const name = call && /^(rgb|hsl)a$/.test(call.name) ? call.name.slice(0, 3) : call?.name;
  let space = name === 'rgb' ? RGB : name === 'color' ? undefined : SPACES[name ?? ''];
  if (!call || (!space && name !== 'color')) {
    // names and hex: React Native knows them all
    const known = call ? null : processColor(text.trim());
    if (typeof known !== 'number') return null;
    const [a, r, g, b] = [24, 16, 8, 0].map((shift) => ((known >>> shift) & 255) / 255) as [number, number, number, number];
    return [r, g, b, a];
  }
  const hasCommas = parts(call.inside, ',').length > 1;
  const [main = '', slash] = hasCommas ? [call.inside] : parts(call.inside, '/');
  let given = parts(main, hasCommas ? ',' : ' ');
  let own: Colour | null = null;
  if (given[0] === 'from') {
    own = read(given[1] ?? '');
    if (!own) return null;
    given = given.slice(2);
  }
  if (name === 'color') {
    space = SPACES[given[0] ?? ''];
    given = given.slice(1);
  }
  if (!space) return null;
  const { full, plain, letters, hue } = space;
  const from = own && space.to([own[0], own[1], own[2]]);
  // `rgb(from red r g b / 0.5)`: a letter stands for that number of the colour
  const settled = (one: string): string => (own && from ? one.replace(/[a-z]+(?![a-z(%])/gi, (word) => (word === 'alpha' ? String(own[3]) : letters.includes(word) && word.length === 1 ? String(round(zero(from[letters.indexOf(word)] ?? 0) / (plain[letters.indexOf(word)] ?? 1), 8)) : word)) : one);
  const number = (one: string | undefined, i: number): number | null => {
    if (one === undefined) return null;
    if (one === 'none') return 0;
    const made = amount(settled(one));
    if (!made) return null;
    if (made.unit === '%') return (made.value / 100) * (full[i] ?? 1);
    return hue === i ? made.value : made.unit === '' ? made.value * (plain[i] ?? 1) : null;
  };
  const [a, b, c] = [0, 1, 2].map((i) => number(given[i], i));
  const written = hasCommas ? given[3] : slash;
  const alpha = written === undefined ? { value: own?.[3] ?? 1, unit: '' } : written === 'none' ? { value: 0, unit: '' } : amount(settled(written));
  if (a == null || b == null || c == null || !alpha) return null;
  const limited: Triple = letters === 'lab' || letters === 'lch' ? [within(a), letters === 'lch' ? Math.max(0, b) : b, c] : letters === 'hsl' ? [a, within(b), within(c)] : [a, b, c];
  return [...space.from(limited), within(alpha.unit === '%' ? alpha.value / 100 : alpha.value)];
}

/** `color-mix(in oklab, red 30%, blue)` */
function mixed(inside: string): Colour | null {
  const lists = parts(inside, ',').map((list) => parts(list, ' '));
  const [, name = 'oklab', direction = 'shorter'] = lists[0]?.[0] === 'in' ? (lists.shift() ?? []) : [];
  const space = SPACES[name];
  if (!space || lists.length !== 2) return null;
  const [first, second] = lists.map((list) => {
    const at = list.findIndex((word) => amount(word)?.unit === '%');
    const colour = read(list.filter((_, i) => i !== at).join(' '));
    return colour && { colour, share: at === -1 ? null : (amount(list[at] ?? '')?.value ?? null) };
  });
  if (!first || !second) return null;
  const a = first.share ?? (second.share === null ? 50 : 100 - second.share);
  const total = a + (second.share ?? 100 - a);
  if (total === 0) return null;
  const [r, g, b, alpha] = between(first.colour, second.colour, 1 - a / total, space, direction);
  return [r, g, b, alpha * Math.min(1, total / 100)];
}

/** The colour some way from one to another, with what they let through counted in, as CSS does. */
function between(from: Colour, to: Colour, at: number, space: Space, direction = 'shorter'): Colour {
  const [a, b] = [space.to([from[0], from[1], from[2]]), space.to([to[0], to[1], to[2]])];
  const alpha = from[3] + (to[3] - from[3]) * at;
  const [x, y, z] = [0, 1, 2].map((i) => {
    // a colour nobody sees has none of its own, and a grey has no hue: each takes the other's
    let [p, q] = [(from[3] === 0 ? b : a)[i] ?? 0, (to[3] === 0 ? a : b)[i] ?? 0];
    if (space.hue !== i) return alpha === 0 ? 0 : (zero(p) * from[3] * (1 - at) + zero(q) * to[3] * at) / alpha;
    if (Number.isNaN(p)) p = q;
    if (Number.isNaN(q)) q = p;
    [p, q] = [zero(p), zero(q)];
    const d = q - p;
    if (direction === 'longer') q += d > 0 && d < 180 ? -360 : d > -180 && d <= 0 ? 360 : 0;
    else if (direction === 'increasing') q += d < 0 ? 360 : 0;
    else if (direction === 'decreasing') q -= d > 0 ? 360 : 0;
    else q += d > 180 ? -360 : d < -180 ? 360 : 0;
    return p + (q - p) * at;
  });
  return [...space.from([x ?? 0, y ?? 0, z ?? 0]), alpha];
}

/** `#18181b`, or `rgba(24, 24, 27, 0.4)` when it lets something through. */
function print([r, g, b, a]: Colour): string {
  const [x = 0, y = 0, z = 0] = [r, g, b].map((c) => Math.round(within(zero(c)) * 255));
  const alpha = round(within(a), 3);
  if (alpha === 1) return `#${[x, y, z].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  return alpha === 0 ? 'transparent' : `rgba(${x}, ${y}, ${z}, ${alpha})`;
}

/** A variable that nobody sets leaves this word in the text, and what asks for it is as if it were not written. */
const UNSET = /\bundefined\b/;

/** Answers are kept, because a component asks for the same few again and again. */
function kept<T>(make: (text: string) => T): (value: Css) => T | undefined {
  const known = new Map<string, T>();
  return (value) => {
    if (value === null || value === undefined || value === '') return undefined;
    const text = String(value);
    if (UNSET.test(text)) return undefined;
    const found = known.get(text);
    if (found !== undefined) return found;
    // a value that moves is another one with every frame
    if (known.size >= 200) known.clear();
    const made = make(text);
    // a size in shares of the window is another one when the phone is turned
    if (!/\d[sld]?v(?:w|h|min|max)\b/.test(text)) known.set(text, made);
    return made;
  };
}

/** Said while the app is being made: what a browser cannot read either is left out there without a word. */
function unread(kind: string, text: string): undefined {
  if (__DEV__) console.warn(`Morph cannot read this ${kind}, so it is left out: ${text}`);
  return undefined;
}

/** A colour of CSS (`color-mix()`, `oklch()`, `rgb(0 0 0 / 40%)`) as one React Native reads. */
export const cssColor = kept((text): string | undefined => {
  const colour = read(text);
  return colour ? print(colour) : unread('colour', text);
});

/** `box-shadow`, with its lengths in points and its colours as React Native reads them. */
export const cssShadow = kept((text): string | undefined => {
  if (text.trim() === 'none') return 'none';
  const drawn: string[] = [];
  for (const layer of parts(text, ',')) {
    const words = parts(layer, ' ');
    const lengths = words.map(amount).filter((one) => one !== null);
    const colours = words.filter((word) => word !== 'inset' && !amount(word));
    const colour: Colour | null = colours[0] ? read(colours[0]) : [0, 0, 0, 1];
    if (!colour || colours.length > 1 || lengths.length < 2 || lengths.length > 4 || lengths.some((one) => one.unit !== 'px' && one.value !== 0)) return unread('shadow', text);
    if (colour[3] === 0 || lengths.every((one) => one.value === 0)) continue;
    drawn.push([...(words.includes('inset') ? ['inset'] : []), ...lengths.map((one) => points(one.value)), print(colour)].join(' '));
  }
  return drawn.length ? drawn.join(', ') : 'none';
});

/** The first `text-shadow` of a text, as React Native has it; nothing for none, and for one nobody could see. */
export const cssTextShadow = kept((text): { color: string; offset: { width: number; height: number }; radius: number } | undefined => {
  const [first = ''] = parts(text, ',');
  if (!first.trim() || first.trim() === 'none') return undefined;
  const words = parts(first, ' ');
  const [x, y, blur, ...more] = words.map(amount).filter((one) => one !== null);
  const [only, ...others] = words.filter((word) => !amount(word));
  const colour: Colour | null = only ? read(only) : [0, 0, 0, 1];
  if (!x || !y || more.length || others.length || !colour) return unread('text shadow', text);
  return colour[3] === 0 ? undefined : { color: print(colour), offset: { width: round(x.value), height: round(y.value) }, radius: round(blur?.value ?? 0) };
});

interface Stop {
  colour: Colour;
  at: string | null;
}

/** Stops in between, where mixing as React Native does would show another colour than mixing in the space that is asked for. */
function finer(stops: readonly Stop[], space: Space): Stop[] {
  const share = (stop: Stop | undefined, otherwise: number): number => (stop?.at?.endsWith('%') ? parseFloat(stop.at) : otherwise);
  return stops.flatMap((stop, i) => {
    const next = stops[i + 1];
    if (!next) return [stop];
    const [low, high] = [share(stop, (i / (stops.length - 1)) * 100), share(next, ((i + 1) / (stops.length - 1)) * 100)];
    const steps = low === high ? [] : [1, 2, 3, 4, 5, 6, 7].map((n) => n / 8);
    return [{ ...stop, at: `${round(low, 2)}%` }, ...steps.map((at): Stop => ({ colour: between(stop.colour, next.colour, at, space), at: `${round(low + (high - low) * at, 2)}%` }))];
  });
}

/** One gradient of CSS: `at` in shares, points or degrees, or null where it is left out. */
export interface Gradient {
  name: string;
  /** where it goes or stands: `to right`, `from 20deg at center` */
  direction: string[];
  stops: { colour: string; at: string | null }[];
}

/** A layer of `background-image` that is a gradient; null for any other. */
export function gradientOf(text: string): Gradient | null {
  const call = called(text);
  if (!call || !/^(?:repeating-)?(?:linear|radial|conic)-gradient$/.test(call.name)) return null;
  const lists = parts(call.inside, ',');
  const [first = ''] = lists;
  const head = read(parts(first, ' ')[0] ?? '') ? '' : (lists.shift() ?? '');
  const [, name = 'srgb'] = /\bin\s+([\w-]+)/.exec(head) ?? [];
  const space = SPACES[name];
  if (!space) return null;
  const direction = parts(head.replace(/\bin\s+[\w-]+(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?/, ''), ' ').map((word) => lengthText(word) ?? word);
  const stops: Stop[] = [];
  for (const list of lists) {
    const [colour, ...places] = parts(list, ' ');
    const made = read(colour ?? '');
    if (!made) return null;
    for (const at of places.length ? places : [null]) {
      const place = at === null ? null : lengthText(at);
      if (place === undefined) return null;
      stops.push({ colour: made, at: place });
    }
  }
  if (stops.length === 1 && stops[0]) stops.push(stops[0]);
  if (!stops.length) return null;
  // places in points, or left out in the middle, are not known as shares: those stops stay as they are
  const isShared = stops.every((stop, i) => stop.at?.endsWith('%') || (stop.at === null && (i === 0 || i === stops.length - 1 || stops.every((one) => one.at === null))));
  const all = name === 'srgb' || !isShared ? stops : finer(stops, space);
  return { name: call.name, direction, stops: all.map(({ colour, at }) => ({ colour: print(colour), at })) };
}

/** A layer of `background-image` as React Native reads it; null for one that it does not draw. */
function gradient(text: string): string | null {
  const made = gradientOf(text);
  if (!made || !/^(?:linear|radial)-gradient$/.test(made.name)) return null;
  return `${made.name}(${[...(made.direction.length ? [made.direction.join(' ')] : []), ...made.stops.map(({ colour, at }) => (at === null ? colour : `${colour} ${at}`))].join(', ')})`;
}

/** `12px`, `40%` or `90deg` out of anything that comes to one. */
function lengthText(text: string): string | undefined {
  const made = amount(text);
  return made ? `${round(made.value)}${made.unit || (made.value === 0 ? 'px' : '')}` : undefined;
}

/** The gradients of a `background`. A colour is none, and neither is a picture. */
export const cssGradient = kept((text): string | undefined => {
  const layers = parts(text, ',').map((layer) => parts(layer, ' ').find((word) => /gradient\(/.test(word)) ?? '').filter(Boolean);
  const drawn = layers.map(gradient);
  if (drawn.includes(null)) unread('gradient', text);
  return drawn.filter(Boolean).join(', ') || 'none';
});

/** The first colour of a gradient that can be seen: for words that would be cut out of it, where nothing cuts. */
export const cssFirstColour = kept((text): string | undefined => {
  for (const layer of parts(text, ',')) {
    const stops = parts(layer, ' ').flatMap((word) => (/gradient\(/.test(word) ? parts(called(word)?.inside ?? '', ',') : []));
    for (const stop of stops) {
      const colour = read(parts(stop, ' ')[0] ?? '');
      if (colour && colour[3] > 0) return print(colour);
    }
  }
  return unread('gradient', text);
});

/** The colour of a `background` that may be a gradient too. */
export const cssBackground = kept((text): string | undefined => {
  const last = parts(parts(text, ',').pop() ?? '', ' ');
  if (last.some((word) => /gradient\(|url\(/.test(word)) && last.length === 1) return 'transparent';
  const colour = last.map(read).find((one) => one !== null);
  return colour ? print(colour) : /gradient\(|url\(|^none$/.test(text) ? 'transparent' : unread('background', text);
});

const HALVES = /^(?:grayscale|sepia|invert)$/;

/** `filter`. What iOS does not draw of it was said when the component was converted. */
export const cssFilter = kept((text): string | undefined => {
  if (text.trim() === 'none') return 'none';
  const steps: string[] = [];
  for (const step of parts(text, ' ')) {
    const call = called(step);
    if (!call) return unread('filter', text);
    if (call.name === 'drop-shadow') {
      const shadow = cssShadow(call.inside);
      if (shadow === undefined) return undefined;
      if (shadow !== 'none') steps.push(`drop-shadow(${shadow})`);
      continue;
    }
    const given = call.inside.trim() ? amount(call.inside) : { value: call.name === 'blur' || call.name === 'hue-rotate' ? 0 : 1, unit: '' as const };
    if (!given) return unread('filter', text);
    if (call.name === 'blur') steps.push(`blur(${points(given.value)})`);
    else if (call.name === 'hue-rotate') steps.push(`hue-rotate(${round(given.value)}deg)`);
    else {
      const share = given.unit === '%' ? given.value / 100 : given.value;
      if (share !== (HALVES.test(call.name) ? 0 : 1)) steps.push(`${call.name}(${round(share)})`);
    }
  }
  return steps.join(' ') || 'none';
});

/** The size of a column or a row, as the Grid of look-grid has it. */
type Track = number | `${number}fr` | 'auto';

function track(text: string): Track | null {
  const word = text.trim().toLowerCase();
  if (/^(?:auto|min-content|max-content|fit-content\(.*\))$/.test(word)) return 'auto';
  const [, share] = /^([\d.]+)fr$/.exec(word) ?? [];
  if (share !== undefined) return `${Number(share)}fr`;
  const call = called(word);
  if (call?.name === 'minmax') {
    const [least = '', most = ''] = parts(call.inside, ',');
    const [from, to] = [track(least), track(most)];
    // the most it may be is what it is while there is room; one that grows with its content is no lower than its least
    return to === 'auto' && typeof from === 'number' ? from : to;
  }
  const made = amount(word);
  if (!made || made.unit === 'deg' || made.unit === 'ms') return null;
  return made.unit === '%' ? `${made.value / 100}fr` : round(made.value);
}

/** `grid-template-columns` and `-rows`: `minmax(0, 1fr) 88px repeat(2, auto)`. */
export const cssTracks = kept((text): Track[] | undefined => {
  const all = parts(text.replace(/\[[^\]]*\]/g, ' '), ' ').flatMap((one): (Track | null)[] => {
    const call = called(one);
    if (call?.name !== 'repeat') return [track(one)];
    const [count = '', ...sizes] = parts(call.inside, ',');
    const own = parts(sizes.join(','), ' ').map(track);
    return Array.from({ length: Math.max(0, Math.floor(Number(count)) || 0) }, () => own).flat();
  });
  return all.every((one) => one !== null) && all.length ? all : unread('list of columns', text);
});

/** The names every browser knows, as the fonts a phone brings: on iOS, and on Android. */
const FONTS: { readonly [name: string]: readonly [ios: string, android: string] } = { monospace: ['Menlo', 'monospace'], 'ui-monospace': ['Menlo', 'monospace'], serif: ['Georgia', 'serif'], 'ui-serif': ['Georgia', 'serif'], georgia: ['Georgia', 'serif'], cursive: ['Snell Roundhand', 'cursive'], fantasy: ['Papyrus', 'casual'] };
const OWN_FONT = /^(?:system-ui|sans-serif|ui-sans-serif|-apple-system|blinkmacsystemfont|segoe ui|roboto|helvetica neue|arial|inherit|initial|unset)$/i;

/** The first of a list of fonts, which is all a phone takes; undefined for the one it uses anyway. */
export function cssFont(value: Css): string | undefined {
  const [first = ''] = parts(String(value ?? ''), ',');
  const name = first.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!name || OWN_FONT.test(name)) return undefined;
  const own = FONTS[name.toLowerCase()];
  return own ? own[Platform.OS === 'ios' ? 0 : 1] : name;
}

/** A length as a style of React Native has it: points as a number, a share as text. */
export function cssLength(value: Css): number | `${number}%` | undefined {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined || value.trim() === '' || UNSET.test(value)) return undefined;
  const made = amount(value);
  if (!made || made.unit === 'deg' || made.unit === 'ms') return unread('length', value);
  return made.unit === '%' ? `${round(made.value)}%` : round(made.value);
}

/** A length where a phone takes only points: the size of text, its lines and its letters. */
export function cssPoints(value: Css): number | undefined {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined || value.trim() === '' || UNSET.test(value)) return undefined;
  const made = amount(value);
  return made?.unit === 'px' ? round(made.value) : unread('length in points', value);
}

/** A plain number, such as an opacity or a factor; a share is a part of 1, and a length counts its points. */
export function cssNumber(value: Css): number | undefined {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined || value.trim() === '' || UNSET.test(value)) return undefined;
  const made = amount(value);
  if (!made) return unread('number', value);
  return round(made.unit === '%' ? made.value / 100 : made.value, 6);
}

const WEIGHTS: Readonly<Record<string, TextStyle['fontWeight']>> = { normal: '400', bold: '700', bolder: '700', lighter: '300' };

/** How heavy text is (`560`, `bold`), as one of the nine weights a phone draws. */
export function cssWeight(value: Css): TextStyle['fontWeight'] {
  const text = String(value ?? '').trim().toLowerCase();
  const weight = Number.parseFloat(text);
  return Number.isFinite(weight) ? (String(Math.min(900, Math.max(100, Math.round(weight / 100) * 100))) as TextStyle['fontWeight']) : WEIGHTS[text];
}

/** A time (`0.3s`, `calc(1.5s / 2)`) in milliseconds, which is how Reanimated counts. What is no time is none. */
export function cssTime(value: Css): number {
  if (value === null || value === undefined || typeof value === 'number' || value.trim() === '' || UNSET.test(value)) return 0;
  const made = amount(value);
  if (!made || (made.unit !== 'ms' && made.value !== 0)) return unread('time', value) ?? 0;
  return round(made.value);
}

type Steps = Extract<NonNullable<TextStyle['transform']>, readonly unknown[]>;

/** `calc(-50% + 10px)` as its share and its points, each a length by itself. Null for what is no such sum. */
export function shareAndPoints(text: string): Amount[] | null {
  const alone = amount(text);
  if (alone) return alone.unit === '%' || alone.unit === 'px' || (alone.unit === '' && alone.value === 0) ? [alone] : null;
  const call = called(text);
  if (!call || (call.name !== '' && call.name !== 'calc')) return null;
  const found = { '%': 0, px: 0 };
  let sign = 1;
  let term: string[] = [];
  const add = (): boolean => {
    const own = term.length === 1 ? shareAndPoints(term[0] ?? '') : shareAndPoints(`calc(${term.join(' ')})`);
    for (const one of own ?? []) found[one.unit === '%' ? '%' : 'px'] += one.value * sign;
    term = [];
    return own !== null;
  };
  const words = parts(call.inside, ' ');
  const product = productOf(words);
  if (product) return product;
  // another sum of one term cannot be taken apart here, and would be asked for again and again
  if (!words.some((word) => word === '+' || word === '-')) return words.length === 1 ? shareAndPoints(words[0] ?? '') : null;
  for (const word of words) {
    if (word !== '+' && word !== '-') term.push(word);
    else {
      if (!add()) return null;
      sign = word === '-' ? -1 : 1;
    }
  }
  return add() ? [{ value: found['%'], unit: '%' }, { value: found.px, unit: 'px' }] : null;
}

/** `0.4 * (100% - 36px)`: every factor but one is a plain number, which goes with the share and with the points. */
function productOf(words: readonly string[]): Amount[] | null {
  if (words.length < 3 || words.some((word, i) => (i % 2 ? word !== '*' && word !== '/' : /^[-+*/]$/.test(word)))) return null;
  let factor = 1;
  let of: Amount[] | null = null;
  for (let i = 0; i < words.length; i += 2) {
    const word = words[i] ?? '';
    const plain = amount(word);
    if (plain?.unit === '') factor *= words[i - 1] === '/' ? 1 / plain.value : plain.value;
    else if (of || words[i - 1] === '/') return null;
    else if (!(of = shareAndPoints(word))) return null;
  }
  return of && Number.isFinite(factor) ? of.map(({ value, unit }) => ({ value: value * factor, unit })) : null;
}

/** What a function of a transform is given, as `stepsOf` takes it: a factor as a number, 0 with the unit it has there. */
function given(name: string, text: string): string | null {
  const made = amount(text);
  if (!made) return null;
  if (name.startsWith('scale')) return made.unit === '%' ? String(round(made.value / 100)) : made.unit === '' ? String(round(made.value)) : null;
  const unit = /^(?:rotate|skew)/.test(name) ? 'deg' : made.unit === '%' ? '%' : 'px';
  return made.unit === unit || made.value === 0 ? `${round(made.value)}${unit}` : null;
}

/** `translate(calc(-50% + 10px), 0)`: a phone moves by the share, and then by the points. */
function moved(name: string, list: readonly string[]): Step[] | null {
  const axes = name === 'translateX' ? ['translateX'] : name === 'translateY' ? ['translateY'] : ['translateX', 'translateY'];
  const steps: Step[] = [];
  for (const [i, axis] of axes.entries()) {
    const made = shareAndPoints(list[i] ?? '0');
    if (!made) return null;
    for (const { value, unit } of made) steps.push({ [axis]: unit === '%' ? `${round(value)}%` : round(value) });
  }
  return steps;
}

/** A turn around any line through the middle, as the matrix it is. */
function turnedAround(ax: number, ay: number, az: number, degrees: number): number[] {
  const long = Math.hypot(ax, ay, az);
  const [x, y, z] = [ax / long, ay / long, az / long];
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  const rest = 1 - cos;
  return [cos + x * x * rest, y * x * rest + z * sin, z * x * rest - y * sin, 0, x * y * rest - z * sin, cos + y * y * rest, z * y * rest + x * sin, 0, x * z * rest + y * sin, y * z * rest - x * sin, cos + z * z * rest, 0, 0, 0, 0, 1];
}

/** One function of a transform; null when a browser could not read it either, or it is a sum no step can have. One that only a phone does not know is left out by itself. */
function step(text: string): Step[] | null {
  const call = called(text);
  if (!call) return null;
  // CSS takes `translatex` too; the steps have a capital inside
  const name = call.name.replace(/^(translate|scale|rotate|skew)([xyz])$/, (_, own: string, axis: string) => own + axis.toUpperCase());
  const list = parts(call.inside, ',');
  if (!list.length) return null;
  if (name === 'matrix') {
    const [a, b, c, d, x, y] = list.map((one) => amount(one)).map((one) => (one?.unit === '' ? one.value : null));
    return a == null || b == null || c == null || d == null || x == null || y == null ? null : [{ matrix: [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, x, y, 0, 1] }];
  }
  if (name === 'matrix3d') {
    const numbers = list.map((one) => amount(one)).map((one) => (one?.unit === '' ? one.value : NaN));
    return numbers.length === 16 && numbers.every(Number.isFinite) ? [{ matrix: numbers }] : null;
  }
  if (name === 'rotate3d') {
    const [x = NaN, y = NaN, z = NaN] = list.slice(0, 3).map((one) => amount(one)?.value);
    const angle = given('rotate', list[3] ?? '');
    return angle === null || !Number.isFinite(x + y + z) ? null : Math.hypot(x, y, z) ? [{ matrix: turnedAround(x, y, z, Number.parseFloat(angle)) }] : [];
  }
  if (/^translate(?:X|Y|Z|3d)?$/.test(name)) {
    const across = name === 'translateZ' ? [] : moved(name, list);
    const depth = name === 'translateZ' ? list[0] : name === 'translate3d' ? list[2] : undefined;
    const made = depth === undefined ? 0 : amount(depth);
    return !across || made === null || (made && made.unit !== 'px' && made.value !== 0) ? null : [...across, ...towards(made ? round(made.value) : 0)];
  }
  const texts = list.map((one) => given(name, one));
  if (texts.includes(null)) return null;
  const made = stepsOf(name, texts.filter((one) => one !== null));
  if (!made.length) unread('step of a transform', text);
  return made;
}

/** `transform` as the list of steps React Native has for it. As in a browser, one function that cannot be read leaves all of it out. */
export const cssTransform = kept((text): Steps | undefined => {
  if (text.trim() === 'none') return [];
  const steps = parts(text, ' ').map(step);
  return steps.includes(null) ? unread('transform', text) : (steps.flat() as unknown as Steps);
});
