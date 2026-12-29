import { bySlash, byComma, onlyWord, round, word, type Part } from './value.js';
import { only, quantity, sum, type Measures } from './quantity.js';

/**
 * CSS colours as sRGB, worked out as a browser does (CSS Color 4 and 5). React Native reads hex, rgb and hsl only, so
 * oklch, lab, color-mix and relative colours have to be settled here. A colour outside sRGB is cut off channel by channel,
 * which is what browsers do on an sRGB screen.
 */
export interface Colour {
  /** gamma-encoded sRGB, 0 to 1, not cut off yet */
  r: number;
  g: number;
  b: number;
  a: number;
}

export const TRANSPARENT: Colour = { r: 0, g: 0, b: 0, a: 0 };

type Triple = [number, number, number];

const M: Measures = { em: sum('px', 16), rem: 16 };

const NAMED = 'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32';
const names = new Map<string, string>();
NAMED.split(' ').forEach((name, i, all) => {
  if (i % 2 === 0) names.set(name, all[i + 1] ?? '');
});
/** The colours a page takes from the system, in the light look every page has unless it says otherwise. */
const SYSTEM: Readonly<Record<string, string>> = { canvas: 'ffffff', canvastext: '000000', field: 'ffffff', fieldtext: '000000', buttonface: 'efefef', buttontext: '000000', linktext: '0000ee', highlight: 'b5d5ff', highlighttext: '000000', graytext: '757575', accentcolor: '0075ff', accentcolortext: 'ffffff' };

function hex(text: string): Colour | null {
  if (!/^[0-9a-f]+$/i.test(text) || ![3, 4, 6, 8].includes(text.length)) return null;
  const long = text.length < 6 ? [...text].map((c) => c + c).join('') : text;
  const at = (i: number): number => Number.parseInt(long.slice(i, i + 2), 16) / 255;
  return { r: at(0), g: at(2), b: at(4), a: long.length === 8 ? at(6) : 1 };
}

const toLinear = (c: number): number => {
  const x = Math.abs(c);
  return Math.sign(c) * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
};
const toGamma = (c: number): number => {
  const x = Math.abs(c);
  return Math.sign(c) * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
};
const each = (t: Triple, f: (x: number) => number): Triple => [f(t[0]), f(t[1]), f(t[2])];
const matrix = (m: readonly Triple[], [x, y, z]: Triple): Triple => m.map((row) => row[0] * x + row[1] * y + row[2] * z) as Triple;

// the matrices of CSS Color 4
const LINEAR_TO_XYZ: Triple[] = [[506752 / 1228815, 87881 / 245763, 12673 / 70218], [87098 / 409605, 175762 / 245763, 12673 / 175545], [7918 / 409605, 87881 / 737289, 1001167 / 1053270]];
const XYZ_TO_LINEAR: Triple[] = [[12831 / 3959, -329 / 214, -1974 / 3959], [-851781 / 878810, 1648619 / 878810, 36519 / 878810], [705 / 12673, -2585 / 12673, 705 / 667]];
const P3_TO_XYZ: Triple[] = [[608311 / 1250200, 189793 / 714400, 198249 / 1000160], [35783 / 156275, 247089 / 357200, 198249 / 2500400], [0, 32229 / 714400, 5220557 / 5000800]];
const XYZ_TO_LMS: Triple[] = [[0.819022437996703, 0.3619062600528904, -0.1288737815209879], [0.0329836539323885, 0.9292868615863434, 0.0361446663506424], [0.0481771893596242, 0.2642395317527308, 0.6335478284694309]];
const LMS_TO_XYZ: Triple[] = [[1.2268798758459243, -0.5578149944602171, 0.2813910456659647], [-0.0405757452148008, 1.112286803280317, -0.0717110580655164], [-0.0763729366746601, -0.4214933324022432, 1.5869240198367816]];
const LMS_TO_OKLAB: Triple[] = [[0.210454268309314, 0.7936177747023054, -0.0040720430116193], [1.9779985324311684, -2.4285922420485799, 0.450593709617411], [0.0259040424655478, 0.7827717124575296, -0.8086757549230774]];
const OKLAB_TO_LMS: Triple[] = [[1, 0.3963377773761749, 0.2158037573099136], [1, -0.1055613458156586, -0.0638541728258133], [1, -0.0894841775298119, -1.2914855480194092]];
const D65_TO_D50: Triple[] = [[1.0479297925449969, 0.022946870601609652, -0.05019226628920524], [0.02962780877005599, 0.9904344267538799, -0.017073799063418826], [-0.009243040646204504, 0.015055191490298152, 0.7518742814281371]];
const D50_TO_D65: Triple[] = [[0.955473421488075, -0.02309845494876471, 0.06325924320057072], [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323], [0.012314014864481998, -0.020507649298898964, 1.330365926242124]];
const D50: Triple = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

const rgbToXyz = (t: Triple): Triple => matrix(LINEAR_TO_XYZ, each(t, toLinear));
const xyzToRgb = (t: Triple): Triple => each(matrix(XYZ_TO_LINEAR, t), toGamma);
const xyzToOklab = (t: Triple): Triple => matrix(LMS_TO_OKLAB, each(matrix(XYZ_TO_LMS, t), Math.cbrt));
const oklabToXyz = (t: Triple): Triple => matrix(LMS_TO_XYZ, each(matrix(OKLAB_TO_LMS, t), (x) => x ** 3));
const xyzToLab = (t: Triple): Triple => {
  const [x, y, z] = matrix(D65_TO_D50, t).map((v, i) => v / (D50[i] ?? 1)).map((v) => (v > 216 / 24389 ? Math.cbrt(v) : ((24389 / 27) * v + 16) / 116)) as Triple;
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const labToXyz = ([l, a, b]: Triple): Triple => {
  const y = (l + 16) / 116;
  const cubed = (v: number): number => (v ** 3 > 216 / 24389 ? v ** 3 : (116 * v - 16) / (24389 / 27));
  const white: Triple = [cubed(a / 500 + y) * D50[0], (l > 8 ? y ** 3 : l / (24389 / 27)) * D50[1], cubed(y - b / 200) * D50[2]];
  return matrix(D50_TO_D65, white);
};
const toPolar = ([l, a, b]: Triple): Triple => {
  const chroma = Math.hypot(a, b);
  return [l, chroma, chroma < 1e-6 ? Number.NaN : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];
};
const fromPolar = ([l, c, h]: Triple): Triple => {
  const angle = ((Number.isNaN(h) ? 0 : h) * Math.PI) / 180;
  return [l, c * Math.cos(angle), c * Math.sin(angle)];
};
const hslToRgb = ([h, s, l]: Triple): Triple => {
  const at = (n: number): number => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [at(0), at(8), at(4)];
};
const hueOf = ([r, g, b]: Triple): { h: number; max: number; min: number } => {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min;
  const h = d < 1e-9 ? Number.NaN : max === r ? (((g - b) / d + 6) % 6) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return { h, max, min };
};
const rgbToHsl = (t: Triple): Triple => {
  const { h, max, min } = hueOf(t);
  const l = (max + min) / 2;
  return [h, max === min ? 0 : (max - l) / Math.min(l, 1 - l), l];
};
const rgbToHwb = (t: Triple): Triple => {
  const { h, max, min } = hueOf(t);
  return [h, min, 1 - max];
};
const hwbToRgb = ([h, w, b]: Triple): Triple => {
  if (w + b >= 1) return each([1, 1, 1], () => w / (w + b));
  return each(hslToRgb([h, 1, 0.5]), (x) => x * (1 - w - b) + w);
};

interface Space {
  from: (rgb: Triple) => Triple;
  to: (own: Triple) => Triple;
  /** which channel is an angle */
  hue: 0 | 2 | null;
  /** what 100% of each channel is */
  full: Triple;
  channels: string;
}
const xyzSpace = (from: (t: Triple) => Triple, to: (t: Triple) => Triple, hue: Space['hue'], full: Triple, channels: string): Space => ({ from: (rgb) => from(rgbToXyz(rgb)), to: (own) => xyzToRgb(to(own)), hue, full, channels });
const same = (t: Triple): Triple => t;

const SPACES: Readonly<Record<string, Space>> = {
  srgb: { from: same, to: same, hue: null, full: [1, 1, 1], channels: 'rgb' },
  'srgb-linear': { from: (t) => each(t, toLinear), to: (t) => each(t, toGamma), hue: null, full: [1, 1, 1], channels: 'rgb' },
  'display-p3': xyzSpace((t) => each(solve(P3_TO_XYZ, t), toGamma), (t) => matrix(P3_TO_XYZ, each(t, toLinear)), null, [1, 1, 1], 'rgb'),
  hsl: { from: rgbToHsl, to: hslToRgb, hue: 0, full: [360, 1, 1], channels: 'hsl' },
  hwb: { from: rgbToHwb, to: hwbToRgb, hue: 0, full: [360, 1, 1], channels: 'hwb' },
  lab: xyzSpace(xyzToLab, labToXyz, null, [100, 125, 125], 'lab'),
  lch: xyzSpace((t) => toPolar(xyzToLab(t)), (t) => labToXyz(fromPolar(t)), 2, [100, 150, 360], 'lch'),
  oklab: xyzSpace(xyzToOklab, oklabToXyz, null, [1, 0.4, 0.4], 'lab'),
  oklch: xyzSpace((t) => toPolar(xyzToOklab(t)), (t) => oklabToXyz(fromPolar(t)), 2, [1, 0.4, 360], 'lch'),
  xyz: xyzSpace(same, same, null, [1, 1, 1], 'xyz'),
  'xyz-d65': xyzSpace(same, same, null, [1, 1, 1], 'xyz'),
  'xyz-d50': xyzSpace((t) => matrix(D65_TO_D50, t), (t) => matrix(D50_TO_D65, t), null, [1, 1, 1], 'xyz'),
};

/** Solves `m * x = t` for a matrix of three rows. */
function solve(m: readonly Triple[], t: Triple): Triple {
  const [a, b, c] = m as [Triple, Triple, Triple];
  const det = (x: Triple, y: Triple, z: Triple): number => x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
  const whole = det(a, b, c);
  const swapped = (i: 0 | 1 | 2): number => {
    const rows = [a, b, c].map((row, n) => row.map((v, j) => (j === i ? (t[n] ?? 0) : v)) as Triple) as [Triple, Triple, Triple];
    return det(...rows) / whole;
  };
  return [swapped(0), swapped(1), swapped(2)];
}

const FUNCTIONS: Readonly<Record<string, string>> = { rgb: 'srgb', rgba: 'srgb', hsl: 'hsl', hsla: 'hsl', hwb: 'hwb', lab: 'lab', lch: 'lch', oklab: 'oklab', oklch: 'oklch' };

/** What a colour may need to know: the text colour where it stands, and whether the page is dark. */
export interface ColourContext {
  current: Colour | null;
  dark?: boolean;
}

/** Reads a colour. Null when the value is none, or rests on `currentcolor` where that is not known. */
export function colour(parts: readonly Part[], context: ColourContext): Colour | null {
  const [part] = parts;
  if (parts.length !== 1 || !part) return null;
  if (part.type === 'word') {
    const text = part.text.toLowerCase();
    if (text.startsWith('#')) return hex(text.slice(1));
    if (text === 'transparent') return TRANSPARENT;
    if (text === 'currentcolor') return context.current;
    const known = names.get(text) ?? SYSTEM[text];
    return known === undefined ? null : hex(known);
  }
  if (part.type !== 'call') return null;
  if (part.name === 'color-mix') return mixed(part.args, context);
  if (part.name === 'light-dark') {
    const [light, dark] = byComma(part.args);
    return colour((context.dark ? dark : light) ?? [], context);
  }
  const space = part.name === 'color' ? null : FUNCTIONS[part.name];
  if (space === undefined) return null;
  return channels(part.args, space, part.name, context);
}

function channels(args: readonly Part[], named: string | null, fn: string, context: ColourContext): Colour | null {
  // `rgb(0, 0, 0, 0.5)` and `rgb(0 0 0 / 50%)`
  const commas = args.some((a) => a.type === 'comma');
  const [main = [], alphaPart] = commas ? [args.filter((a) => a.type !== 'comma'), undefined] : bySlash(args);
  let rest = [...main];
  let origin: Colour | null = null;
  if (word(rest[0]) === 'from') {
    origin = colour(rest[1] ? [rest[1]] : [], context);
    if (!origin) return null;
    rest = rest.slice(2);
  }
  let spaceName = named;
  if (spaceName === null) {
    spaceName = word(rest[0]) ?? '';
    rest = rest.slice(1);
  }
  const space = SPACES[spaceName];
  if (!space) return null;
  const own = origin ? space.from([origin.r, origin.g, origin.b]) : null;
  const isRgb = fn === 'rgb' || fn === 'rgba';
  // inside `rgb(from …)` the letters stand for 0 to 255
  const letters = new Map<string, number>();
  if (own) [...space.channels].forEach((letter, i) => letters.set(letter, zero(own[i] ?? 0) * (isRgb ? 255 : fn === 'hsl' || fn === 'hwb' ? (i ? 100 : 1) : 1)));
  if (origin) letters.set('alpha', origin.a);
  const value = (part: Part | undefined, i: number): number | null => {
    if (!part) return null;
    if (word(part) === 'none') return 0;
    const q = quantity(withLetters(part, letters), M);
    if (!q) return null;
    const share = only(q, '%');
    const plainNumber = only(q, '');
    const angle = only(q, 'deg');
    if (space.hue === i) return angle ?? plainNumber;
    if (plainNumber !== null && !isPercent(part)) return isRgb ? plainNumber / 255 : (fn === 'hsl' || fn === 'hsla' || fn === 'hwb') ? plainNumber / 100 : plainNumber;
    return share === null ? null : (share / 100) * (space.full[i] ?? 1);
  };
  const values = [0, 1, 2].map((i) => value(rest[i], i));
  if (values.some((v) => v === null)) return null;
  const alpha = alphaOf(commas ? rest[3] : alphaPart?.[0], letters, origin);
  if (alpha === null) return null;
  const [a, b, c] = values as Triple;
  // lightness and chroma have limits; hue goes round
  const limited: Triple = /^(?:ok)?l(?:ab|ch)$/.test(spaceName) ? [clamp(a, 0, space.full[0]), spaceName.endsWith('ch') ? Math.max(0, b) : b, c] : spaceName === 'hsl' ? [a, clamp(b, 0, 1), clamp(c, 0, 1)] : [a, b, c];
  const [r, g, blue] = space.to(limited);
  return { r, g, b: blue, a: alpha };
}

const zero = (x: number): number => (Number.isNaN(x) ? 0 : x);
const isPercent = (part: Part): boolean => part.type === 'number' && part.unit === '%';
export const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));

function withLetters(part: Part, letters: ReadonlyMap<string, number>): Part {
  if (part.type === 'word') {
    const held = letters.get(part.text.toLowerCase());
    return held === undefined ? part : { type: 'number', value: held, unit: '' };
  }
  return part.type === 'call' ? { ...part, args: part.args.map((a) => withLetters(a, letters)) } : part;
}

function alphaOf(part: Part | undefined, letters: ReadonlyMap<string, number>, origin: Colour | null): number | null {
  if (!part) return origin?.a ?? 1;
  if (word(part) === 'none') return 0;
  const q = quantity(withLetters(part, letters), M);
  const share = isPercent(part) || only(q, '') === null ? only(q, '%') : null;
  const value = share !== null ? share / 100 : only(q, '');
  return value === null ? null : clamp(value, 0, 1);
}

/** `color-mix(in oklab, red 30%, blue)` */
function mixed(args: readonly Part[], context: ColourContext): Colour | null {
  const lists = byComma(args);
  const method = word(lists[0]?.[0]) === 'in' ? lists.shift() : undefined;
  const space = SPACES[(method && word(method[1])) ?? 'oklab'];
  const direction = method?.[2] ? word(method[2]) : 'shorter';
  if (!space || lists.length !== 2) return null;
  const read = lists.map((list) => {
    const at = list.findIndex((p) => only(quantity(p, M), '%') !== null && word(p) === null && !(p.type === 'number' && p.unit === ''));
    const share = at === -1 ? null : only(quantity(list[at], M), '%');
    const made = colour(list.filter((_, i) => i !== at), context);
    return made ? { made, share } : null;
  });
  const [first, second] = read;
  if (!first || !second) return null;
  let [p1, p2] = [first.share, second.share];
  if (p1 === null && p2 === null) [p1, p2] = [50, 50];
  p1 ??= 100 - (p2 ?? 0);
  p2 ??= 100 - p1;
  const total = p1 + p2;
  if (total === 0) return null;
  const result = between(first.made, second.made, p2 / total, space, direction ?? 'shorter');
  return { ...result, a: result.a * Math.min(1, total / 100) };
}

/** The colour some way from one to another, in a colour space, with the alpha counted in as CSS does. */
function between(from: Colour, to: Colour, at: number, space: Space, direction = 'shorter'): Colour {
  const [a, b] = [space.from([from.r, from.g, from.b]), space.from([to.r, to.g, to.b])];
  // a colour that is fully see-through has no colour of its own: it takes the other's
  const alpha = from.a + (to.a - from.a) * at;
  const out = [0, 1, 2].map((i) => {
    let [x, y] = [from.a === 0 ? (b[i] ?? 0) : (a[i] ?? 0), to.a === 0 ? (a[i] ?? 0) : (b[i] ?? 0)];
    if (space.hue === i) {
      if (Number.isNaN(x)) x = y;
      if (Number.isNaN(y)) y = x;
      [x, y] = [zero(x), zero(y)];
      const d = y - x;
      if (direction === 'longer') y += d > 0 && d < 180 ? -360 : d > -180 && d <= 0 ? 360 : 0;
      else if (direction === 'increasing') y += d < 0 ? 360 : 0;
      else if (direction === 'decreasing') y -= d > 0 ? 360 : 0;
      else y += d > 180 ? -360 : d < -180 ? 360 : 0;
      return x + (y - x) * at;
    }
    const weighed = zero(x) * from.a * (1 - at) + zero(y) * to.a * at;
    return alpha === 0 ? 0 : weighed / alpha;
  }) as Triple;
  const [r, g, blue] = space.to(out);
  return { r, g, b: blue, a: alpha };
}

export function mixIn(space: string, from: Colour, to: Colour, at: number): Colour {
  return between(from, to, at, SPACES[space] ?? (SPACES.srgb as Space));
}

/** A colour as React Native reads it: `#18181b`, or `rgba(24, 24, 27, 0.4)` when it lets something through. */
export function printColour({ r, g, b, a }: Colour): string {
  const [x, y, z] = [r, g, b].map((c) => Math.round(clamp(zero(c), 0, 1) * 255)) as Triple;
  const alpha = round(clamp(a, 0, 1), 3);
  if (alpha === 1) return `#${[x, y, z].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  return alpha === 0 ? 'transparent' : `rgba(${x}, ${y}, ${z}, ${alpha})`;
}

/** Whether a value is one word that can only be a colour, or a call that gives one. */
export function isColour(part: Part): boolean {
  if (part.type === 'call') return part.name in FUNCTIONS || part.name === 'color' || part.name === 'color-mix' || part.name === 'light-dark';
  const text = onlyWord([part]);
  return text !== null && (text.startsWith('#') || text === 'transparent' || text === 'currentcolor' || names.has(text) || text in SYSTEM);
}
