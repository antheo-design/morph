import { Dimensions, processColor } from 'react-native';
import { isColor, type MotionScalar } from './motion-mix';

type Values = { [key: string]: unknown };

/** What a target says of several sides at once, and the style each side has on a phone. */
const SIDES: { readonly [name: string]: readonly string[] } = {
  padding: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
  margin: ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'],
  inset: ['top', 'right', 'bottom', 'left'],
  borderRadius: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
  borderWidth: ['borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'],
  gap: ['rowGap', 'columnGap'],
};
/** Which of up to four values a side takes when fewer are written, as in CSS. */
const TAKES = [[0, 0, 0, 0], [0, 1, 0, 1], [0, 1, 2, 1], [0, 1, 2, 3]] as const;

const WHOLE = new Map(Object.entries(SIDES).flatMap(([name, sides]) => sides.map((side) => [side, name] as const)));

/** The styles that say something of a side when nothing says it of the side alone, the nearest first. */
export function aroundOf(key: string): string[] {
  const whole = WHOLE.get(key);
  if (!whole) return [];
  const across = /^(padding|margin)(Top|Bottom|Left|Right)$/.exec(key);
  return across ? [`${across[1]}${/Top|Bottom/.test(across[2] ?? '') ? 'Vertical' : 'Horizontal'}`, whole] : [whole];
}

/** The name a value goes by in the author's target and its transition, when that is another than the style's. */
export const writtenAs = (key: string): string | undefined => (key === 'backgroundColor' ? 'background' : WHOLE.get(key));

/** Values that are moved as places: a share of the element and points can be mixed in them. */
const PLACES = new Set(['x', 'y', 'translateX', 'translateY']);
export const isPlace = (key: string): boolean => PLACES.has(key);

/** What no style of a phone has. The conversion says which of a target's values these are. */
const NOTHING = /^(?:--.*|cursor|willChange|touchAction|(?:Webkit|Moz|ms)[A-Z]\w*|clipPath|mask\w*|backdropFilter|textShadow|background(?:Image|Position|Size|Repeat|Clip|Origin|Attachment)|transition\w*|animation\w*)$/;

const said = new Set<string>();
/** Tells the developer once of a value that is left out, which on a phone would end the app or do nothing. */
function leaveOut(key: string, value: unknown): undefined {
  const message = `${key}: ${JSON.stringify(value)} of a Motion target is no value a phone reads, and is left out.`;
  if (__DEV__ && !said.has(message)) console.warn(message);
  said.add(message);
  return undefined;
}

/** A length as a share of the element, in percent, and points. */
interface Length {
  share: number;
  points: number;
}
type Term = Length & { factor: number | null };

/** A length of CSS, sums and products of `calc()` included. Null for what is none, or needs more than a sum. */
export function lengthOf(text: string): Length | null {
  const window = Dimensions.get('window');
  const [least, most] = [Math.min(window.width, window.height), Math.max(window.width, window.height)];
  const tokens = text.match(/calc\(|[()*/]|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?[a-z%]*|[-+]|[^\s]/gi) ?? [];
  let at = 0;
  const scaled = ({ share, points, factor }: Term, by: number): Term => ({ share: share * by, points: points * by, factor: factor === null ? null : factor * by });
  const one = (): Term | null => {
    const token = tokens[at++];
    if (token === '-' || token === '+') {
      const next = one();
      return next && scaled(next, token === '-' ? -1 : 1);
    }
    if (token === '(' || token === 'calc(') {
      const inside = sum();
      return tokens[at++] === ')' ? inside : null;
    }
    const [, digits, unit = ''] = /^([\d.]+(?:e[-+]?\d+)?)([a-z%]*)$/i.exec(token ?? '') ?? [];
    if (digits === undefined) return null;
    const value = parseFloat(digits);
    if (unit === '') return { share: 0, points: 0, factor: value };
    if (unit === '%') return { share: value, points: 0, factor: null };
    const [, side] = /^[sld]?v(w|h|min|max)$/.exec(unit) ?? [];
    const size = side ? { w: window.width, h: window.height, min: least, max: most }[side] : undefined;
    const points = size !== undefined ? size / 100 : unit === 'px' ? 1 : unit === 'rem' || unit === 'em' ? 16 : null;
    return points === null ? null : { share: 0, points: value * points, factor: null };
  };
  const product = (): Term | null => {
    let left = one();
    while (left && (tokens[at] === '*' || tokens[at] === '/')) {
      const operator = tokens[at++];
      const right = one();
      if (!right) return null;
      if (operator === '/') left = right.factor ? scaled(left, 1 / right.factor) : null;
      else left = right.factor !== null ? scaled(left, right.factor) : left.factor !== null ? scaled(right, left.factor) : null;
    }
    return left;
  };
  function sum(): Term | null {
    let left = product();
    while (left && (tokens[at] === '+' || tokens[at] === '-')) {
      const sign = tokens[at++] === '-' ? -1 : 1;
      const right = product();
      // a number and a length do not add up
      if (!right || (left.factor === null) !== (right.factor === null)) return null;
      left = { share: left.share + sign * right.share, points: left.points + sign * right.points, factor: left.factor === null || right.factor === null ? null : left.factor + sign * right.factor };
    }
    return left;
  }
  const made = sum();
  if (!made || at < tokens.length) return null;
  // in a target a number without a unit is in points
  return { share: made.share, points: made.factor ?? made.points };
}

/** What needs the size of the window, or a sum, to be read. */
const NEEDS_SIZES = /\d[sld]?v(?:w|h|min|max)\b|^\s*(?:calc|min|max|clamp)\(/;

/** Styles that take a length and nothing else: any other text in one of them ends the app. */
const LENGTHS = /^(?:x|y|translate[XY]|(?:min|max)?(?:[wW]idth|[hH]eight)|top|right|bottom|left|inset|gap|rowGap|columnGap|flexBasis|fontSize|lineHeight|letterSpacing|(?:padding|margin)\w*|border\w*(?:Width|Radius))$/;
const SIZED_BY_CONTENT = /^(?:auto|(?:fit|min|max)-content)$/;

function lengthValue(key: string, text: string): MotionScalar | undefined {
  if (SIZED_BY_CONTENT.test(text) || !(NEEDS_SIZES.test(text) || LENGTHS.test(key))) return text;
  const length = lengthOf(text);
  if (!length) return leaveOut(key, text);
  if (!NEEDS_SIZES.test(text)) return text;
  const { share, points } = length;
  if (!share) return points;
  if (!points) return `${share}%`;
  // only a place can be two steps, one of a share and one of points
  return isPlace(key) ? `calc(${share}% + ${points}px)` : leaveOut(key, text);
}

/** A colour with numbers in it, which can be mixed; undefined for what a phone reads no colour in. */
function colourValue(key: string, text: string): MotionScalar | undefined {
  // a shape takes the colour of the text around it
  if (isColor(text) || ((key === 'fill' || key === 'stroke') && /^(?:none|currentcolor)$/i.test(text))) return text;
  const colour = processColor(text);
  if (typeof colour !== 'number') return leaveOut(key, text);
  const whole = colour >>> 0;
  return `rgba(${(whole >> 16) & 255}, ${(whole >> 8) & 255}, ${whole & 255}, ${Math.round(((whole >>> 24) / 255) * 1000) / 1000})`;
}

function valueOf(key: string, value: unknown): MotionScalar | null | undefined {
  if (typeof value === 'number' || value === null) return value;
  if (typeof value !== 'string') return undefined;
  if (value.includes('var(')) return leaveOut(key, value);
  if (/color$|^(?:fill|stroke)$/i.test(key)) return colourValue(key, value);
  // a box of a phone is a flex box or none
  if (key === 'display') return value === 'none' || value === 'contents' ? value : 'flex';
  if (/^(?:boxShadow|filter|d|points)$/.test(key)) return value;
  return lengthValue(key, value);
}

/** One value or keyframes, each read as a phone does; undefined when one of them cannot be. */
function read(key: string, given: unknown): unknown {
  if (!Array.isArray(given)) return valueOf(key, given);
  const list = given.map((value) => valueOf(key, value));
  return list.includes(undefined) ? undefined : list;
}

/** `'10px 20px'` as the value of each side. */
function sidesOf(value: unknown, count: number): unknown[] {
  const parts = typeof value === 'string' ? value.trim().split(/\s+(?![^(]*\))/) : [value];
  const takes = TAKES[Math.min(parts.length, 4) - 1] ?? TAKES[0];
  return Array.from({ length: count }, (_, i) => parts[takes[i] ?? 0]);
}

/** `'1px solid red'` as the styles a phone has for it, each of which moves by itself. */
function borderOf(name: string, given: unknown): Values {
  const parts = (value: unknown): { width: string; color: string | undefined; line: string | undefined } => {
    const words = String(value).trim().split(/\s+(?![^(]*\))/);
    const line = words.find((word) => /^(?:none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/.test(word));
    const width = words.find((word) => /^[-.\d]|^calc\(/.test(word));
    return { width: line === 'none' || line === 'hidden' ? '0px' : (width ?? '1px'), line, color: words.find((word) => word !== line && word !== width) };
  };
  const list = (Array.isArray(given) ? given : [given]).map((value) => (value === null ? null : parts(value)));
  const each = (read: (part: ReturnType<typeof parts>) => string | undefined): unknown => {
    const values = list.map((part) => part && read(part));
    return values.includes(undefined) ? undefined : Array.isArray(given) ? values : values[0];
  };
  const line = list.at(-1)?.line;
  return { [`${name}Width`]: each(({ width }) => width), [`${name}Color`]: each(({ color }) => color), ...(line === 'dashed' || line === 'dotted' ? { borderStyle: line } : {}) };
}

/**
 * A target of Motion as a phone reads it: `background` is a colour, `100vw` is so many points, `display: 'block'` is
 * `flex`, and what no phone has is left out. `split` holds the names whose sides differ in some target of the element:
 * from then on each side is a value of its own.
 */
export function phoneTarget(target: Values, split: Set<string>): Values {
  const out: Values = {};
  for (const [name, given] of Object.entries(target)) {
    if (name === 'transition' || given === undefined) out[name] = given;
    else if (name === 'transitionEnd') out[name] = phoneTarget(given as Values, split);
    else if (NOTHING.test(name)) continue;
    else if (/^border(?:Top|Right|Bottom|Left)?$/.test(name)) {
      for (const [key, value] of Object.entries(phoneTarget(borderOf(name, given), split))) if (value !== undefined) out[key] = value;
    } else {
      const key = name === 'background' ? 'backgroundColor' : name;
      const sides = SIDES[key];
      if (sides && (Array.isArray(given) ? given : [given]).some((value) => typeof value === 'string' && /\S\s+\S/.test(value) && !/^\s*calc\([^()]*\)\s*$/.test(value))) split.add(key);
      if (!sides || !split.has(key)) {
        const value = read(key, given);
        if (value !== undefined) out[key] = value;
        continue;
      }
      const lists = (Array.isArray(given) ? given : [given]).map((value) => sidesOf(value, sides.length));
      sides.forEach((side, i) => {
        const value = read(side, Array.isArray(given) ? lists.map((list) => list[i]) : lists[0]?.[i]);
        if (value !== undefined) out[side] = value;
      });
    }
  }
  return out;
}
