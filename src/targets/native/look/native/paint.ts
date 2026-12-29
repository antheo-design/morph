import * as t from '@babel/types';
import { mixIn, printColour, type Colour } from '../css/colour.js';
import { only, quantity, type Quantity } from '../css/quantity.js';
import { byComma, onlyWord, printValue, round, word, type Part } from '../css/value.js';
import type { Paint } from '../../plan.js';
import type { Reading } from './reading.js';
import { running, runs, textOf } from './running.js';
import { codeValue, hasCode, isCode, numberOf, plainCode, withUnit, type NativeValue, type Plain, hasAround } from './values.js';
import { isDrawnAround, isOnIos, notOnIos, UNKNOWN_ON_IOS } from '../../ios-filters.js';

/** Shadows, gradients, filters and transforms: CSS values that React Native takes in a form of its own. */

const points = (value: number): string => (value === 0 ? '0' : `${round(value)}px`);

/** `light-dark(0 1px 2px #0003, none)`: it may only hold a colour on either side, and makes nothing of what it is in otherwise. */
const isNoColour = (part: Part): boolean => part.type === 'call' && part.name === 'light-dark' && byComma(part.args).some((side) => side.length > 1 && side.some((p) => p.type === 'number'));

/** All shadows and rings of an element as one `boxShadow`, without the ones that draw nothing. */
export function boxShadow(r: Reading, value: readonly Part[] = r.value('box-shadow')): NativeValue | undefined {
  if (onlyWord(value) === 'none') return 'none';
  if (value.some(isNoColour)) return r.lose('box-shadow', 'light-dark() chooses between two colours, not between two shadows, so a browser leaves it out as well: put it where the colour of the shadow stands', 'info');
  if (runs(r, value)) return running(r, 'box-shadow', value, 'cssShadow');
  const drawn: string[] = [];
  for (const layer of byComma(value)) {
    const inset = layer.some((p) => word(p) === 'inset');
    const lengths: number[] = [];
    const rest: Part[] = [];
    for (const part of layer) {
      if (word(part) === 'inset') continue;
      const size = lengths.length < 4 ? only(quantity(part, r.measures()), 'px') : null;
      if (size === null) rest.push(part);
      else lengths.push(size);
    }
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    const colour = rest.length ? r.colourOf(rest) : r.current();
    if (!colour) return r.lose('box-shadow', 'its colour cannot be read');
    if (colour.a === 0 || (x === 0 && y === 0 && blur === 0 && spread === 0)) continue;
    drawn.push([...(inset ? ['inset'] : []), points(x), points(y), ...(blur || spread ? [points(blur)] : []), ...(spread ? [points(spread)] : []), printColour(colour)].join(' '));
  }
  return drawn.length ? drawn.join(', ') : 'none';
}

/** One side of the first text shadow, as React Native draws one. */
export function outlineIn(r: Reading): Extract<Paint, { kind: 'outline' }> | null {
  const value = r.value('-webkit-text-stroke-width');
  const word = onlyWord(value);
  const width = word ? (LINES[word] ?? null) : hasAround(value) ? running(r, '-webkit-text-stroke-width', value, 'cssPoints') : r.length('-webkit-text-stroke-width');
  const colour = r.value('-webkit-text-stroke-color').length ? r.colour('-webkit-text-stroke-color') : r.colour('color');
  if (width === null || width === undefined || colour === undefined) return null;
  const [thick, tone] = [isCode(width) ? width.code : width, isCode(colour) ? colour.code : colour];
  if (typeof thick === 'string' || typeof tone === 'number') return null;
  return { kind: 'outline', width: thick as number | t.Expression, color: tone as string | t.Expression, ...(printValue(r.value('paint-order')).startsWith('stroke') ? { under: true as const } : {}) };
}

const LINES: Readonly<Record<string, number>> = { thin: 1, medium: 3, thick: 5 };

export function textShadow(r: Reading, side: 'color' | 'offset' | 'radius'): NativeValue | Plain | undefined {
  const value = r.value('text-shadow');
  if (hasAround(value)) return r.lose('text-shadow', 'it hangs on a variable from around the component, and is left out: hand the value over as a prop');
  if (onlyWord(value) === 'none' || !value.length) return undefined;
  const isLength = (part: Part): boolean => (part.type === 'code' ? !!part.unit : quantity(part, r.measures()) !== null);
  if (byComma(value).length > 1) r.lose('text-shadow', 'only the first of its text shadows shows', 'info');
  const [first = []] = byComma(value);
  const isWhole = first.length === 1 && first[0]?.type === 'code';
  const own = isWhole || first.some((part) => !isLength(part)) ? null : r.current();
  if (runs(r, first)) {
    // its colour is the one of the words where it says none
    const read = running(r, 'text-shadow', own ? [...first, { type: 'word', text: printColour(own) }] : first, 'cssTextShadow');
    return isCode(read) ? codeValue(t.optionalMemberExpression(read.code, t.identifier(side), false, true)) : undefined;
  }
  const [x = 0, y = 0, blur = 0] = first.map((p) => only(quantity(p, r.measures()), 'px')).filter((n): n is number => n !== null);
  const colour = own ?? r.colourOf(first.filter((part) => !isLength(part))) ?? r.current();
  if (!colour || colour.a === 0) return undefined;
  return { color: printColour(colour), offset: { width: round(x), height: round(y) }, radius: round(blur) }[side];
}

interface Stop {
  colour: Colour;
  at: number | null;
}

/**
 * Gradients as React Native reads them. It mixes in plain sRGB; a gradient in another space (Tailwind 4 mixes in oklab)
 * gets the stops in between that keep every colour within what an eye can tell.
 */
export function backgroundImage(r: Reading): NativeValue | undefined {
  if (cutsWords(r)) return blends(r) ? r.lose('background-blend-mode', 'the words take the gradient as it is, without mixing its layers') ?? 'none' : 'none';
  const open = r.openBackground('background-image');
  return open ? running(r, 'background-image', open, 'cssGradient') : picture(r, 'background-image', r.value('background-image'));
}

/** `background-color`, which a text that is only known when it runs may say together with a gradient. */
export function backgroundColour(r: Reading): NativeValue | undefined {
  // what the layers mix with is drawn with them
  if (cutsWords(r) || (blends(r) && layersIn(r))) return 'transparent';
  const open = r.openBackground('background-color');
  return open ? running(r, 'background-color', open, 'cssBackground') : r.colour('background-color');
}

function picture(r: Reading, css: string, value: readonly Part[]): NativeValue | undefined {
  if (onlyWord(value) === 'none') return 'none';
  if (value.length === 1 && value[0]?.type === 'code') return running(r, css, value, 'cssGradient');
  // drawn as a whole by the skin pass, so that the layers stay in their order
  if (css === 'background-image' && needsLayers(r) && layersIn(r)) return 'none';
  const isRunning = runs(r, value);
  const run: Part[] = [];
  const layers: string[] = [];
  for (const layer of byComma(value)) {
    const [image] = layer;
    // which gradient it is shows when it runs
    if (image?.type === 'code' && layer.length === 1) {
      if (run.length) run.push({ type: 'comma' });
      run.push(image);
      continue;
    }
    if (image?.type !== 'call' || layer.length > 1) {
      if (image && word(image) !== 'none') r.lose(css, 'one of its layers cannot be read, so it is left out');
      continue;
    }
    if (image.name === 'url' || image.name === 'image-set') {
      const site = image.name === 'url' ? siteFile(image) : null;
      r.lose(css, site ? `"${site}" is a file of the website, and a phone has no such address: give its full https address` : 'a phone has no picture behind a box: put an <img> in it that fills it');
      continue;
    }
    // what is left is for the skin pass (see moves.ts)
    if (!/^(?:linear|radial)-gradient$/.test(image.name)) continue;
    if (isRunning) {
      if (run.length) run.push({ type: 'comma' });
      run.push(image);
      continue;
    }
    const made = gradient(r, image.name, byComma(image.args));
    if (made) layers.push(made);
    else r.lose(css, 'its gradient cannot be read');
  }
  if (run.length) return running(r, css, run, 'cssGradient');
  return layers.length ? layers.join(', ') : 'none';
}

/** `bg-clip-text`: the background shows only where the words are. */
export const cutsWords = (r: Reading): boolean => onlyWord(r.value('background-clip')) === 'text';

/** The first colour of the gradient that clear words are cut out of: what is left of it where nothing cuts. */
export function cutColour(r: Reading): NativeValue | null {
  for (let at: Reading | null = r; at; at = at.around()) {
    if (!cutsWords(at)) continue;
    const value = at.value('background-image');
    const open = at.openBackground('background-image');
    // a gradient that is one text when the app runs, which is read then
    if (open ?? value[0]?.type === 'code') return running(at, 'background-image', open ?? value, 'cssFirstColour') ?? null;
    const layers = byComma(value).flatMap(([image]) => (image?.type === 'call' ? [image] : []));
    if (!layers.length) {
      const plain = at.colourOf(at.value('background-color'));
      return plain && printColour(plain);
    }
    let first: Colour | null = null;
    for (const [part] of layers.flatMap((image) => (image.name === 'url' ? [] : byComma(image.args)))) {
      const made = part ? at.colourOf([part]) : null;
      // one that nothing shines through, as the words are what cuts
      if (made?.a === 1) return printColour(made);
      if (made && made.a > 0) first ??= made;
      if (part && !made && !first && hasCode([part]) && !(part.type === 'code' && part.unit)) return at.runningColour([part], 'background-image') ?? null;
    }
    return first ? printColour({ ...first, a: 1 }) : '#000000';
  }
  return null;
}

/** Whether every picture of a value is a straight or round gradient that a phone draws. */
const isDrawn = (r: Reading, value: readonly Part[]): boolean =>
  byComma(value).every(([image, ...more]) => !more.length && image?.type === 'call' && /^(?:linear|radial)-gradient$/.test(image.name) && (runs(r, [image]) || gradient(r, image.name, byComma(image.args)) !== null));

/** The colour words are filled with; `-webkit-text-fill-color` paints over the other where a style sheet has it. */
export const fillOf = (r: Reading): string => (r.value('-webkit-text-fill-color').length ? '-webkit-text-fill-color' : 'color');

/** The gradient that clear words are cut out of: undefined where none is, null for one a phone cannot draw. */
export function wordsPicture(r: Reading): NativeValue | null | undefined {
  const value = r.value('background-image');
  if (!cutsWords(r) || onlyWord(value) === 'none' || r.colourOf(r.value(fillOf(r)))?.a !== 0) return undefined;
  return isDrawn(r, value) ? picture(r, 'background-image', value) : null;
}

/** What a mask says besides its picture, and the values that leave a gradient as large as its box. */
const PLAIN_MASK: readonly [name: RegExp, plain: RegExp][] = [
  [/size$/, /^(?:auto|cover|contain|100%)(?: (?:auto|100%))?$/],
  [/(?:origin|clip)$/, /^border-box$/],
  [/mode$/, /^(?:match-source|alpha)$/],
];

/** The gradient an element fades out along: undefined where none is, null for one a phone cannot draw. */
export function maskPicture(r: Reading): NativeValue | null | undefined {
  const value = r.value('mask-image');
  if (!value.length || onlyWord(value) === 'none') return undefined;
  if (!isDrawn(r, value)) return null;
  for (const name of ['mask-size', 'mask-origin', 'mask-clip', 'mask-mode']) {
    const said = byComma(r.value(name)).map((one) => printValue(one));
    if (said.some((one) => one && !PLAIN_MASK.some(([of, plain]) => of.test(name) && plain.test(one)))) return null;
  }
  const how = compositeOf(r);
  if (!how.length) return picture(r, 'mask-image', value);
  if (how.some((one) => one !== 'intersect')) return null;
  const cuts = cutsOf(r);
  return cuts.length ? picture(r, 'mask-image', cuts.flatMap((layer, i): Part[] => (i ? [{ type: 'comma' }, ...layer] : [...layer]))) : undefined;
}

/**
 * An edge and nothing inside it, as the web draws an edge in a gradient: the content box cut out of the whole box, with a
 * padding as thick as the edge. Undefined where no mask is, null for a mask that is none of this.
 */
export function ringMask(r: Reading): true | null | undefined {
  const value = r.value('mask-image');
  if (!value.length || onlyWord(value) === 'none') return undefined;
  const layers = byComma(value);
  const how = compositeOf(r);
  if (layers.length !== 2 || !layers.every((layer) => covers(r, layer)) || !how.length || how.some((one) => one !== 'exclude')) return null;
  const clips = byComma(asked(r, 'clip')).map((one) => printValue(one));
  if (clips.length !== 2 || !['content-box', 'border-box'].every((one) => clips.includes(one))) return null;
  // a share is of what is around the box, which the box itself does not know
  return ['top', 'right', 'bottom', 'left'].some((side) => printValue(r.value(`padding-${side}`)).includes('%')) ? null : true;
}

/** What a mask of tiles, places and drawings says, for the helper that draws each of its layers. */
export type MaskList = 'image' | 'size' | 'position' | 'repeat';

/** One list of a mask as a text of CSS: undefined where none is, null for a mask the helper does not draw. */
export function maskList(r: Reading, list: MaskList): NativeValue | null | undefined {
  const value = r.value('mask-image');
  if (!value.length || onlyWord(value) === 'none') return undefined;
  if (!byComma(value).every((layer) => isLayer(r, layer)) || compositeOf(r).some((one) => one !== 'intersect')) return null;
  for (const name of ['origin', 'clip', 'mode']) if (byComma(asked(r, name)).some((one) => !PLAIN_MASK.some(([of, plain]) => of.test(name) && plain.test(printValue(one))))) return null;
  const said = list === 'image' ? value : asked(r, list);
  if (!said.length) return undefined;
  const text = textOf(r, said);
  return text && codeValue(text);
}

/** All of such a mask, for what draws it around an element that moves. */
export function maskIn(r: Reading): Extract<Paint, { kind: 'mask' }> | null {
  const [image, size, position, repeat] = (['image', 'size', 'position', 'repeat'] as const).map((list) => {
    const value = maskList(r, list);
    return isCode(value) ? value.code : typeof value === 'string' ? t.stringLiteral(value) : null;
  });
  if (!image) return null;
  const said = Object.entries({ size, position, repeat }).filter(([, value]) => value);
  return { kind: 'mask', image, ...(Object.fromEntries(said) as object), ...(layersTogether(r) ? { all: true as const } : {}), ...(isSketchedMask(r) ? { sketched: true as const } : {}) };
}

/** `-webkit-box-reflect` as a text of CSS; null in a box that cuts off what is outside of it, for the mirror image stands there. */
export function reflection(r: Reading): NativeValue | null | undefined {
  const value = r.value('-webkit-box-reflect');
  if (!value.length || onlyWord(value) === 'none') return undefined;
  if ([r.word('overflow-x'), r.word('overflow-y')].some((one) => one && one !== 'visible')) return null;
  const text = textOf(r, value);
  return text && codeValue(text);
}

/** Whether the layers of such a mask hold together. */
export const layersTogether = (r: Reading): true | undefined => (compositeOf(r).length ? true : undefined);

/** What a mask leaves unsaid; `mask` sets all of it. */
const UNSAID: Readonly<Record<string, RegExp>> = { size: /^auto$/, position: /^0%?(?: 0%?)?$/, repeat: /^repeat$/ };

/** One of the lists of a mask, empty where it says no more than nothing would. */
const asked = (r: Reading, name: string): readonly Part[] => {
  const value = r.value(`mask-${name}`);
  return UNSAID[name] && byComma(value).every((one) => UNSAID[name]?.test(printValue(one))) ? [] : value;
};

/** A gradient, or the address of a picture; `url(#edge)` is a mask that is drawn in the page. */
function isLayer(r: Reading, layer: readonly Part[]): boolean {
  if (isDrawn(r, layer)) return true;
  const [only, more] = layer;
  if (!only || more) return false;
  if (only.type === 'call' && only.name === 'repeating-linear-gradient' && isTile(r, only.args)) return true;
  if (isSketched(only)) return textOf(r, layer) !== null;
  const starts = only.type !== 'code' ? printValue([only]) : t.isTemplateLiteral(only.code) ? (only.code.quasis[0]?.value.cooked ?? '') : '';
  // a text that is made elsewhere, or an address that is: the helper sees what it is
  if (only.type === 'code' ? !only.unit && (!starts || /^\s*url\(\s*["']?$/i.test(starts)) : only.type === 'call' && only.name === 'url' && only.args[0]?.type === 'code') return true;
  return (only.type === 'code' && /^\s*(?:linear|radial)-gradient\(/.test(starts)) || /^\s*url\(\s*["']?(?:data:image|https?:|\/\/)/i.test(starts);
}

/** Whether no style of a phone draws a gradient, which is drawn with Skia then: one round a point, or again and again. */
const isSketched = (image: Part | undefined): boolean => image?.type === 'call' && /^(?:conic-gradient|repeating-(?:linear|radial|conic)-gradient)$/.test(image.name);

/** Whether a mask has a layer that is drawn with Skia. */
export const isSketchedMask = (r: Reading): true | undefined => (byComma(r.value('mask-image')).some(([image]) => isSketched(image) && !(image?.type === 'call' && image.name === 'repeating-linear-gradient' && isTile(r, image.args))) ? true : undefined);

/** Whether a gradient that repeats goes straight down or across from its start for so many points: the helper draws one length of it as a tile. */
function isTile(r: Reading, args: readonly Part[]): boolean {
  if (byComma(r.value('mask-size')).some((one) => printValue(one) !== 'auto')) return false;
  const [first = [], ...rest] = byComma(args);
  const isWay = /^(?:to (?:top|right|bottom|left)|(?:0|90|180|270)deg)$/.test(printValue(first));
  const stops = isWay ? rest : [first, ...rest];
  const [start, end] = [stops[0]?.[1], stops.at(-1)?.at(-1)];
  return stops.length > 1 && (!start || (start.type === 'number' && start.value === 0)) && end?.type === 'number' && end.unit === 'px' && end.value > 0 && stops.every(([colour]) => !!colour && r.colourOf([colour]) !== null);
}

/** How the layers of a mask come together, where that is not one over the other. */
const compositeOf = (r: Reading): string[] => r.value('mask-composite').flatMap((part) => word(part) ?? []).filter((one) => one !== 'add');

/** What is there in every mask: one that covers everything takes nothing away. */
const cutsOf = (r: Reading): (readonly Part[])[] => byComma(r.value('mask-image')).filter((layer) => !covers(r, layer));

/** Whether an element shows only where all the gradients of its mask do. */
export const masksTogether = (r: Reading): true | undefined => (compositeOf(r).length && cutsOf(r).length > 1 && maskPicture(r) ? true : undefined);

/** Whether a gradient is solid from end to end. */
function covers(r: Reading, [image]: readonly Part[]): boolean {
  if (image?.type !== 'call' || hasCode([image])) return false;
  const colours = byComma(image.args).flatMap(([first]) => (first ? (r.colourOf([first]) ?? []) : []));
  return colours.length > 0 && colours.every((one) => one.a === 1);
}

/** What a gradient says before its colours, the space it mixes in, and its colours. */
function partsOf(r: Reading, args: readonly Part[][]): { head: Part[]; space: string; lists: readonly Part[][] } {
  const [first = []] = args;
  const isHead = first.length > 0 && !r.colourOf(first.slice(0, 1));
  const head = isHead ? [...first] : [];
  const lists = isHead ? args.slice(1) : args;
  const at = head.findIndex((p) => word(p) === 'in');
  let space = 'srgb';
  if (at !== -1) {
    space = word(head[at + 1]) ?? 'srgb';
    // `in oklch longer hue`
    head.splice(at, /^(?:shorter|longer|increasing|decreasing)$/.test(word(head[at + 2]) ?? '') ? 4 : 2);
  }
  return { head, space, lists };
}

function gradient(r: Reading, name: string, args: readonly Part[][]): string | null {
  const { head, space, lists } = partsOf(r, args);
  const said = name === 'radial-gradient' ? placeOf(r, head) : printValue(head);
  if (said === null) return null;
  const direction = head.length ? `${said}, ` : '';
  const inPoints = stopsInPoints(r, lists);
  if (inPoints) return `${name}(${direction}${inPoints.join(', ')})`;
  const mixed = stopsOf(r, lists, space, (place) => only(quantity(place, r.measures()), '%'));
  if (!mixed) return null;
  const { all, isWritten } = mixed;
  const written = all.map(({ colour, at: place }, i) => {
    const evenly = Math.abs((place ?? 0) - (i / (all.length - 1)) * 100) < 0.05;
    return `${printColour(colour)}${evenly && isWritten ? '' : ` ${round(place ?? 0, 2)}%`}`;
  });
  return `${name}(${direction}${written.join(', ')})`;
}

/** `45rem 50rem at top`: the size and place of a round gradient, in points and shares. */
function placeOf(r: Reading, head: readonly Part[]): string | null {
  const said = head.map((part) => {
    if (word(part) !== null || (part.type === 'number' && part.value === 0)) return printValue([part]);
    const at = quantity(part, r.measures());
    const [px, share] = [only(at, 'px'), only(at, '%')];
    return px !== null ? `${round(px)}px` : share !== null ? `${round(share)}%` : null;
  });
  return said.every((one) => one !== null) ? said.join(' ') : null;
}

/** The colours of a gradient, each with its place in hundredths, as a mixing in sRGB needs them. */
function stopsOf(r: Reading, lists: readonly Part[][], space: string, share: (place: Part) => number | null): { all: Stop[]; /** none was added in between */ isWritten: boolean } | null {
  const stops: Stop[] = [];
  for (const [colourPart, ...places] of lists) {
    const colour = colourPart ? r.colourOf([colourPart]) : null;
    if (!colour) return null;
    const positions = places.map(share);
    if (positions.some((p) => p === null)) return null;
    for (const position of positions.length ? positions : [null]) stops.push({ colour, at: position });
  }
  if (!stops.length) return null;
  if (stops.length === 1 && stops[0]) stops.push(stops[0]);
  const even = spread(stops);
  const all = space === 'srgb' ? even : refined(even, space);
  return { all, isWritten: all.length === stops.length };
}

/**
 * Stops of which some stand at points, as in a pattern of dots; null when none does, or one stands at both. React Native
 * puts those without a place between the others itself, and one before the one it follows where that one is.
 */
function stopsInPoints(r: Reading, lists: readonly Part[][]): string[] | null {
  let some = false;
  const written: string[] = [];
  for (const [colourPart, ...places] of lists) {
    const colour = colourPart ? r.colourOf([colourPart]) : null;
    if (!colour) return null;
    if (!places.length) written.push(printColour(colour));
    for (const place of places) {
      const at = quantity(place, r.measures());
      const [px, share] = [only(at, 'px'), only(at, '%')];
      if (px) some = true;
      // React Native reads no place without a unit, not even 0
      if (px !== null || (place.type === 'number' && place.value === 0)) written.push(`${printColour(colour)} ${round(px ?? 0)}px`);
      else if (share !== null) written.push(`${printColour(colour)} ${round(share)}%`);
      else {
        const near = nearShare(at);
        if (near === null) return null;
        some = true;
        written.push(`${printColour(colour)} ${near}%`);
      }
    }
  }
  return some && written.length > 1 ? written : null;
}

/** `calc(26% + 0.6px)`: an edge that is softened by less than a point, which stands at its share. */
function nearShare(at: Quantity | null): number | null {
  const { '%': share, px, ...others } = (at?.kind === 'sum' ? at.of : {}) as Partial<Record<string, number>>;
  return share !== undefined && Math.abs(px ?? 0) <= 1 && !Object.values(others).some(Boolean) ? round(share) : null;
}

/** Stops without a place stand at even distances between those that have one. */
function spread(stops: readonly Stop[]): Stop[] {
  const out = stops.map((s) => ({ ...s }));
  const [first] = out;
  const last = out[out.length - 1];
  if (first && first.at === null) first.at = 0;
  if (last && last.at === null) last.at = 100;
  let highest = 0;
  for (const s of out) if (s.at !== null) s.at = highest = Math.max(highest, s.at);
  for (let i = 1; i < out.length; i++) {
    if (out[i]?.at !== null) continue;
    let end = i;
    while (out[end]?.at === null) end++;
    const from = out[i - 1]?.at ?? 0;
    const to = out[end]?.at ?? 100;
    for (let k = i; k < end; k++) {
      const stop = out[k];
      if (stop) stop.at = from + ((to - from) * (k - i + 1)) / (end - i + 1);
    }
  }
  return out;
}

/** Adds stops between two where mixing in sRGB would show another colour than mixing in the space asked for. */
function refined(stops: readonly Stop[], space: string): Stop[] {
  const out: Stop[] = [];
  const far = (a: Colour, b: Colour): number => Math.max(Math.abs(a.r * a.a - b.r * b.a), Math.abs(a.g * a.a - b.g * b.a), Math.abs(a.b * a.a - b.b * b.a), Math.abs(a.a - b.a)) * 255;
  const between = (from: Stop, to: Stop, whole: [Colour, Colour], low: number, high: number, depth: number): void => {
    const middle = (low + high) / 2;
    const wanted = mixIn(space, ...whole, middle);
    const drawn = mixIn('srgb', from.colour, to.colour, 0.5);
    if (depth > 3 || far(wanted, drawn) < 3) return;
    const stop: Stop = { colour: wanted, at: ((from.at ?? 0) + (to.at ?? 0)) / 2 };
    between(from, stop, whole, low, middle, depth + 1);
    out.push(stop);
    between(stop, to, whole, middle, high, depth + 1);
  };
  stops.forEach((stop, i) => {
    out.push(stop);
    const next = stops[i + 1];
    if (next && next.at !== stop.at) between(stop, next, [stop.colour, next.colour], 0, 1, 0);
  });
  return out;
}

type Step = { readonly [name: string]: NativeValue };

/** `translate`, `rotate`, `scale` and `transform` written as one `transform`. */
function wholeTransform(r: Reading): Part[] {
  const own = (property: string): readonly Part[] => (onlyWord(r.value(property)) === 'none' ? [] : r.value(property));
  const call = (name: string, args: readonly Part[]): Part[] => (args.length ? [{ type: 'call', name, args: args.flatMap((a, i) => (i ? [{ type: 'comma' } as const, a] : [a])) }] : []);
  const rotate = own('rotate');
  return [...call('translate', own('translate')), ...call(`rotate${rotate.length > 1 ? (word(rotate[0]) ?? '') : ''}`, rotate.slice(-1)), ...call('scale', own('scale')), ...own('transform')];
}

/** What of a transform has no sense in a flat drawing, or cannot be taken apart into steps there. */
const NOT_ON_SHAPES = /^(?:matrix|matrix3d|perspective|rotate3d)$/;

/**
 * The transform of a shape in a drawing, for native-runtime/look-shape: with the steps that do nothing (`scale(1)`), so
 * that those of two points of an animation stand beside each other.
 */
export function shapeTransform(r: Reading): NativeValue | undefined {
  const odd = wholeTransform(r).find((part) => part.type === 'call' && NOT_ON_SHAPES.test(part.name));
  if (odd?.type === 'call') return r.lose('transform', `${odd.name}() is not worked out for a shape of a drawing: write it with translate, rotate, scale or skew`);
  return transform(r, true);
}

/** `translate`, `rotate`, `scale` and `transform` as the one list of React Native, in the order CSS applies them. `whole`: also what does nothing. */
export function transform(r: Reading, whole = false): NativeValue | undefined {
  const all = wholeTransform(r);
  if (hasAround(all)) return running(r, 'transform', all, 'cssTransform');
  const steps: Step[] = [];
  const move = (axis: 'X' | 'Y', part: Part | undefined, property: string): void => {
    if (!part) return;
    const code = hasCode([part]) ? r.sizeOf(part, property) : null;
    // a share of its own size plus points, worked out when it runs: two moves add up
    if (code && 'split' in code) {
      const { share, points } = code.split;
      steps.push({ [`translate${axis}`]: typeof points === 'number' ? round(points) : codeValue(points) }, { [`translate${axis}`]: typeof share === 'number' ? `${round(share)}%` : codeValue(withUnit(share, '%')) });
      return;
    }
    if (code) {
      const made = r.print(code, property);
      if (made !== undefined) steps.push({ [`translate${axis}`]: made });
      return;
    }
    const q = quantity(part, r.measures());
    if (!q) return;
    // a share of its own size plus points: two moves add up
    if (q.kind === 'sum' && q.of['%'] && q.of.px) steps.push({ [`translate${axis}`]: `${round(q.of['%'])}%` }, { [`translate${axis}`]: round(q.of.px) });
    else {
      const size = r.sizeOf(part, property);
      const made = size ? r.print(size, property) : undefined;
      if (made !== undefined && (whole || made !== 0)) steps.push({ [`translate${axis}`]: made });
    }
  };
  /** `translateZ`: the way along x of a box that is turned aside is the way towards the eye. None when it is 0, as `translateZ(0)` is written to put a box on a layer of its own. */
  const nearer = (part: Part | undefined): void => {
    const size = part && r.sizeOf(part, 'transform');
    const made = size ? r.print(size, 'transform') : undefined;
    if (made === undefined || made === null || made === 0) return;
    if (typeof made === 'number' || isCode(made)) steps.push({ rotateY: '90deg' }, { translateX: isCode(made) ? codeValue(t.unaryExpression('-', made.code)) : -made }, { rotateY: '-90deg' });
    else r.lose('transform', 'how far it comes nearer is no length');
  };
  const translate = r.value('translate');
  if (translate.length && onlyWord(translate) !== 'none') {
    move('X', translate[0], 'translate');
    move('Y', translate[1], 'translate');
  }
  const angle = (part: Part | undefined): NativeValue | null => {
    if (part?.type === 'code') return { code: withUnit(part.code, 'deg'), key: `deg ${JSON.stringify(part.code.loc?.start ?? '')}` };
    const degrees = only(quantity(part, r.measures()), 'deg');
    return degrees === null ? null : `${round(degrees)}deg`;
  };
  const factor = (part: Part | undefined): NativeValue | null => {
    if (!part) return null;
    if (hasCode([part])) {
      const code = part.type === 'code' && part.text && !part.unit ? numberOf(part.code, 1) : plainCode(part, r.measures());
      return code ? codeValue(code) : (r.lose('transform', 'how much it grows is put together when it runs, from parts a phone cannot add') ?? null);
    }
    const q = quantity(part, r.measures());
    const share = part.type === 'number' && part.unit === '%' ? only(q, '%') : null;
    const plain = share !== null ? share / 100 : (only(q, '') ?? (only(q, '%') === null ? null : (only(q, '%') ?? 0) / 100));
    return plain === null ? null : round(plain);
  };
  const turn = (part: Part | undefined, axis = ''): void => {
    const made = angle(part);
    if (made !== null && (whole || made !== '0deg')) steps.push({ [`rotate${axis}`]: made });
  };
  const grow = (x: Part | undefined, y: Part | undefined): void => {
    const [a, b] = [factor(x), y ? factor(y) : null];
    if (a === null) return;
    if (b === null || (!isCode(a) && a === b)) {
      if (whole || a !== 1) steps.push({ scale: a });
      return;
    }
    if (whole || a !== 1) steps.push({ scaleX: a });
    if (whole || b !== 1) steps.push({ scaleY: b });
  };
  const rotate = r.value('rotate');
  if (rotate.length && onlyWord(rotate) !== 'none') turn(rotate[rotate.length - 1], rotate.length > 1 ? (word(rotate[0]) ?? '').toUpperCase().replace('Z', '') : '');
  const scale = r.value('scale');
  if (scale.length && onlyWord(scale) !== 'none') grow(scale[0], scale[1] ?? scale[0]);
  const list = r.value('transform');
  // `rotate(${angle})`: whether a unit is in it shows only when it runs
  if (list.some((part) => part.type === 'code' || (part.type === 'call' && !/^(?:scale|matrix)/.test(part.name) && part.args.some((a) => a.type === 'code' && (!a.unit || part.name === 'rotate3d'))))) {
    const made = running(r, 'transform', list, 'cssTransform');
    if (!made || !isCode(made) || !steps.length) return made;
    return codeValue(t.arrayExpression([...stepNodes(steps), t.spreadElement(made.code)]));
  }
  for (const call of list) {
    if (call.type !== 'call') continue;
    const [a, b, third] = byComma(call.args).map((x) => x[0]);
    switch (call.name) {
      case 'translate':
      case 'translate3d':
        move('X', a, 'transform');
        move('Y', b, 'transform');
        nearer(third);
        break;
      case 'translatex':
        move('X', a, 'transform');
        break;
      case 'translatey':
        move('Y', a, 'transform');
        break;
      case 'scale':
      case 'scale3d':
        grow(a, b ?? a);
        break;
      case 'scalex':
        grow(a, { type: 'number', value: 1, unit: '' });
        break;
      case 'scaley':
        grow({ type: 'number', value: 1, unit: '' }, a);
        break;
      case 'rotate':
      case 'rotatez':
        turn(a);
        break;
      case 'rotatex':
        turn(a, 'X');
        break;
      case 'rotatey':
        turn(a, 'Y');
        break;
      case 'skew':
      case 'skewx':
      case 'skewy': {
        const [x, y] = call.name === 'skewy' ? [undefined, a] : [a, call.name === 'skew' ? b : undefined];
        for (const [axis, part] of [['X', x], ['Y', y]] as const) {
          const made = angle(part);
          if (made !== null && (whole || made !== '0deg')) steps.push({ [`skew${axis}`]: made });
        }
        break;
      }
      case 'perspective': {
        const distance = only(quantity(a, r.measures()), 'px');
        if (distance) steps.push({ perspective: round(distance) });
        break;
      }
      case 'matrix':
      case 'matrix3d': {
        // what is a thousandth here is a step of the eye in a perspective: none of it is rounded away
        const numbers = byComma(call.args).map(([x]) => (x && hasCode([x]) ? factor(x) : only(quantity(x, r.measures()), '')));
        const [m1 = 1, m2 = 0, m3 = 0, m4 = 1, tx = 0, ty = 0] = numbers;
        const all = numbers.length === (call.name === 'matrix' ? 6 : 16) && numbers.every((x) => x !== null) ? (call.name === 'matrix' ? [m1, m2, 0, 0, m3, m4, 0, 0, 0, 0, 1, 0, tx, ty, 0, 1] : numbers) : null;
        if (!all) r.lose('transform', `the numbers of ${call.name}() are no numbers here`);
        else steps.push({ matrix: all.some(isCode) ? codeValue(t.arrayExpression(all.map((x) => (isCode(x) ? x.code : t.valueToNode(x))))) : (all as number[]) });
        break;
      }
      case 'rotate3d': {
        const [x, y, z] = [a, b, third].map((part) => only(quantity(part, r.measures()), ''));
        const degrees = only(quantity(byComma(call.args)[3]?.[0], r.measures()), 'deg');
        if (x == null || y == null || z == null || degrees === null) r.lose('transform', 'the axis or the angle of rotate3d() is no number here');
        else if (degrees && Math.hypot(x, y, z)) steps.push({ matrix: turnedAround(x, y, z, degrees).map((n) => round(n, 6)) });
        break;
      }
      case 'translatez':
        nearer(a);
        break;
      default:
        r.lose('transform', `a phone has no ${call.name}()`);
    }
  }
  if (!steps.length) return [];
  if (steps.some((s) => Object.values(s).some(isCode))) {
    return codeValue(t.arrayExpression(stepNodes(steps)));
  }
  return steps as Plain;
}

/** A turn around any line through the middle, as the matrix it is. */
function turnedAround(ax: number, ay: number, az: number, degrees: number): number[] {
  const long = Math.hypot(ax, ay, az);
  const [x, y, z] = [ax / long, ay / long, az / long];
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  const rest = 1 - cos;
  return [cos + x * x * rest, y * x * rest + z * sin, z * x * rest - y * sin, 0, x * y * rest - z * sin, cos + y * y * rest, z * y * rest + x * sin, 0, x * z * rest + y * sin, y * z * rest - x * sin, cos + z * z * rest, 0, 0, 0, 0, 1];
}

const stepNodes = (steps: readonly Step[]): t.ObjectExpression[] => steps.flatMap((s) => Object.entries(s)).map(([name, v]) => t.objectExpression([t.objectProperty(t.identifier(name), isCode(v) ? v.code : t.valueToNode(v))]));

const ORIGINS: Readonly<Record<string, string>> = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' };

export const transformOrigin = (r: Reading): NativeValue | undefined => placeIn(r, 'transform-origin');

/** `transform-origin`, or `perspective-origin`: how far across and down in a box, and how far before it. */
export function placeIn(r: Reading, property: 'transform-origin' | 'perspective-origin'): NativeValue | undefined {
  const value = r.value(property);
  const [first] = value;
  if (!first) return undefined;
  if (first.type === 'code' && first.whole) return codeValue(first.code);
  const words = value.map(word);
  // `top left` and `left top` are the same place
  const vertical = words.findIndex((x) => x === 'top' || x === 'bottom');
  const ordered = vertical === 0 ? [value[1], value[0]] : [value[0], value[1]];
  const made = [...ordered, ...(value[2] ? [value[2]] : [])].map((part): NativeValue | null => {
    if (!part) return '50%';
    const named = ORIGINS[word(part) ?? ''];
    if (named) return named;
    const size = r.sizeOf(part, property);
    return (size && r.print(size, property)) ?? null;
  });
  if (made.some((x) => x === null) || hasAround(value)) return hasAround(value) ? r.lose(property, 'it hangs on a variable from around the component, so what turns or grows does so around its middle: hand the place over as a prop') : undefined;
  // React Native takes a list only with all three
  if (made.some((x) => isCode(x as NativeValue))) return codeValue(t.arrayExpression([...made, 0].slice(0, 3).map((x) => (isCode(x as NativeValue) ? (x as { code: t.Expression }).code : t.valueToNode(x)))));
  return made.map((x) => (typeof x === 'number' ? points(x) : x)).join(' ');
}

export function filter(r: Reading): NativeValue | undefined {
  const value = r.value('filter');
  if (onlyWord(value) === 'none' || !value.length) return 'none';
  if (value.some((part) => part.type === 'call' && part.name === 'url')) return r.lose('filter', 'a filter that an SVG describes (url) changes a box only in a browser');
  if (runs(r, value)) {
    const around = filteredIn(r);
    for (const call of value) if (call.type === 'call' && !isOnIos(call.name) && !(around && isDrawnAround(call.name))) r.lose('filter', notOnIos(call.name));
    if (!around && value.some((part) => part.type === 'code')) r.lose('filter', UNKNOWN_ON_IOS);
    return running(r, 'filter', value, 'cssFilter');
  }
  const steps: string[] = [];
  for (const call of value) {
    if (call.type !== 'call') continue;
    const name = call.name;
    if (name === 'drop-shadow') {
      const lengths = call.args.map((p) => only(quantity(p, r.measures()), 'px'));
      const [x = 0, y = 0, blur = 0] = lengths.filter((n): n is number => n !== null);
      const rest = call.args.filter((_, i) => lengths[i] === null);
      const made = rest.length ? r.colourOf(rest) : r.current();
      if (!made || made.a === 0) continue;
      steps.push(`drop-shadow(${points(x)} ${points(y)} ${points(blur)} ${printColour(made)})`);
    } else if (name === 'blur') {
      const size = only(quantity(call.args[0], r.measures()), 'px');
      if (size) steps.push(`blur(${points(size)})`);
      else continue;
    } else if (name === 'hue-rotate') {
      const turn = only(quantity(call.args[0], r.measures()), 'deg');
      if (turn) steps.push(`hue-rotate(${round(turn)}deg)`);
      else continue;
    } else {
      const amount = call.args[0];
      const share = amount?.type === 'number' && amount.unit === '%' ? amount.value / 100 : only(quantity(amount, r.measures()), '');
      const rest = /^(?:grayscale|sepia|invert)$/.test(name) ? 0 : 1;
      if (share === null || share === rest) continue;
      steps.push(`${name}(${round(share)})`);
    }
    // an empty box that is only blurred is drawn with Skia (glowIn)
    if (!isOnIos(name) && !glowIn(r) && !(isDrawnAround(name) && filteredIn(r))) r.lose('filter', notOnIos(name));
  }
  return steps.length ? steps.join(' ') : 'none';
}

/** The gradient a property holds, as React Native writes it; null when it holds anything else, or more than one where `alone`. */
export function gradientIn(r: Reading, property: 'background-image' | 'mask-image', alone: boolean): string | null {
  const layers = byComma(r.value(property));
  if (alone && layers.length !== 1) return null;
  const made = layers.map(([image, ...more]) => (image?.type === 'call' && !more.length && /^(?:linear|radial)-gradient$/.test(image.name) ? gradient(r, image.name, byComma(image.args)) : null));
  return made.length && made.every((one) => one !== null) ? made.join(', ') : null;
}

const colourList = ({ all: stops }: { all: readonly Stop[] }): { colors: string[]; positions: number[] } => ({ colors: stops.map((s) => printColour(s.colour)), positions: stops.map((s) => round((s.at ?? 0) / 100, 4)) });

/** A single `conic-gradient()` with everything about it known. */
export function sweepIn(r: Reading): Extract<Paint, { kind: 'sweep' }> | null {
  const [[image, ...more] = [], ...others] = byComma(r.value('background-image'));
  if (image?.type !== 'call' || image.name !== 'conic-gradient' || more.length || others.length || boxesOf(r).length) return null;
  const { head, space, lists } = partsOf(r, byComma(image.args));
  const turn = (part: Part | undefined): number | null => (part?.type === 'number' && part.value === 0 ? 0 : only(quantity(part, r.measures()), 'deg'));
  let from = 0;
  const middle: [number, number] = [0.5, 0.5];
  for (let i = 0; i < head.length; ) {
    const says = word(head[i]);
    if (says === 'from') {
      const angle = turn(head[i + 1]);
      if (angle === null) return null;
      from = angle;
      i += 2;
    } else if (says === 'at') {
      const places = head.slice(i + 1, head.findIndex((p, k) => k > i && word(p) === 'from') === -1 ? undefined : head.findIndex((p, k) => k > i && word(p) === 'from'));
      const shares = places.map((p) => ({ left: 0, top: 0, center: 0.5, right: 1, bottom: 1 })[word(p) ?? ''] ?? ((share) => (share === null ? null : share / 100))(only(quantity(p, r.measures()), '%')));
      if (!shares.length || shares.length > 2 || shares.some((s) => s === null)) return null;
      // `at top left`, `at left`: a word for a side may come first
      const isTurned = /^(?:top|bottom)$/.test(word(places[0]) ?? '') || /^(?:left|right)$/.test(word(places[1]) ?? '');
      const [a, b = 0.5] = (isTurned ? [shares[1] ?? 0.5, shares[0]] : shares) as number[];
      middle[0] = a ?? 0.5;
      middle[1] = b;
      i += 1 + places.length;
    } else return null;
  }
  const stops = stopsOf(r, lists, space, (place) => only(quantity(place, r.measures()), '%') ?? ((angle) => (angle === null ? null : angle / 3.6))(turn(place)));
  return stops && { kind: 'sweep', from: round(from), at: middle, ...colourList(stops) };
}

const USUAL = { 'background-size': /^(?:auto|auto auto|100% 100%|cover|contain)$/, 'background-position': /^(?:0(?:%|px)? 0(?:%|px)?|0(?:%|px)?|left|top|left top|top left)$/, 'background-repeat': /^(?:repeat|repeat repeat)$/, 'background-origin': /^padding-box$/, 'background-clip': /^border-box$/ } as const;
type BoxOf = keyof typeof USUAL;

/** What says where the layers of a background lie, other than all over the element. */
const boxesOf = (r: Reading): BoxOf[] => {
  // a gradient fills its room whichever way it is asked to; a picture has a size of its own
  const isPicture = r.value('background-image').some((p) => p.type === 'call' && p.name === 'url');
  return (Object.keys(USUAL) as BoxOf[]).filter((name) => byComma(r.value(name)).some((one) => !(isPicture && name === 'background-size' ? /^auto(?: auto)?$/ : USUAL[name]).test(printValue(one))));
};

/** Whether a length is points and a share of the box in one, which a style of a phone cannot say: `calc(100% - 12px)`. */
function isSum(r: Reading, part: Part, name: 'background-size' | 'background-position'): boolean {
  if (part.type !== 'call' || !/^(?:calc|min|max|clamp)$/.test(part.name)) return false;
  const size = r.sizeOf(part, name);
  return !size || !('points' in size || 'share' in size || 'code' in size);
}

/** Whether the layers of a background mix with each other or with its colour. */
export const blends = (r: Reading): boolean => r.value('background-image').some((part) => part.type === 'call') && r.value('background-blend-mode').some((part) => part.type === 'word' && part.text !== 'normal');

/** Whether a background has a layer that no style of a phone draws, or layers that are cut to boxes of their own. */
export function needsLayers(r: Reading): boolean {
  if (cutsWords(r)) return false;
  const layers = byComma(r.value('background-image'));
  if (blends(r) || layers.some(([image]) => image?.type === 'call' && image.name === 'url')) return true;
  if (layers.some(([image]) => image?.type === 'call' && /^(?:conic-gradient|repeating-(?:linear|radial|conic)-gradient)$/.test(image.name))) return !sweepIn(r);
  if (layers.some(([image]) => image?.type === 'call') && isRepainted(r)) return true;
  if (layers.some(([image]) => image?.type === 'call') && (['background-size', 'background-position'] as const).some((name) => r.value(name).some((part) => isSum(r, part, name)))) return true;
  return layers.length > 1 && (['background-clip', 'background-origin'] as const).some((name) => new Set(byComma(r.value(name)).map(printValue)).size > 1);
}

/** Whether `@keyframes` move a variable a background hangs on: its painter draws it anew at each step, and no style of a phone does. */
function isRepainted(r: Reading): boolean {
  const { cascade, element, part } = r.at;
  if (part || !cascade.mentions(element, 'animation-name')) return false;
  const { keyframes, properties } = cascade.sheets;
  const now = printValue(r.value('background-image'));
  return r.value('animation-name').some((one) => {
    const steps = one.type === 'word' || one.type === 'string' ? keyframes.get(one.text) : undefined;
    return !!steps?.some(({ declarations }) => {
      const typed = declarations.filter(({ name, value }) => properties.has(name) && value.length === 1 && value[0]?.type === 'number');
      if (!typed.length) return false;
      // a turn of 360 degrees ends where it began, so it is asked of a place on the way
      const inline = typed.map(({ name, value }) => ({ kind: 'set' as const, name, value: value.map((part): Part => (part.type === 'number' ? { ...part, value: part.value * 0.37 + 0.5 } : part)), when: true as const, node: element.source?.node ?? t.nullLiteral() }));
      return printValue(r.with({ ...element, inline: [...element.inline, ...inline] }).value('background-image')) !== now;
    });
  });
}

/** The address of a picture that is a file of the website, or lies beside a style sheet: `/art/cover.png`. */
function siteFile({ args }: Extract<Part, { type: 'call' }>): string | null {
  const [address] = args;
  return address?.type === 'string' && args.length === 1 && !/^(?:https?:|data:image|blob:|\/\/)/i.test(address.text) ? address.text : null;
}

/** A list of gradients and pictures with all that says where they lie, for a painter that reads it as CSS does; null where one of them cannot be had. */
export function layersIn(r: Reading): Extract<Paint, { kind: 'layers' }> | null {
  const layers = byComma(r.value('background-image'));
  // the colour of a `background` may stand in a layer of its own, which has no picture
  if (!layers.every(([image, ...more]) => onlyWord(image ? [image] : []) === 'none' ? !more.length : image?.type === 'call' && !more.length && (image.name === 'url' ? siteFile(image) === null : /^(?:repeating-)?(?:linear|radial|conic)-gradient$/.test(image.name)))) return null;
  const image = textOf(r, r.value('background-image'));
  if (!image) return null;
  const paint: Extract<Paint, { kind: 'layers' }> = { kind: 'layers', image };
  for (const name of boxesOf(r)) {
    const text = textOf(r, r.value(name));
    if (!text) return null;
    paint[name.slice('background-'.length) as 'size' | 'position' | 'repeat' | 'origin' | 'clip'] = text;
  }
  if (blends(r)) {
    const [blend, color] = [textOf(r, r.value('background-blend-mode')), textOf(r, r.value('background-color'))];
    if (!blend) return null;
    paint.blend = blend;
    if (color && !t.isStringLiteral(color, { value: '' })) paint.color = color;
  }
  return paint;
}

/** The one length of a `filter` that only blurs, in points; null for any other. */
function blurIn(r: Reading, property: 'filter' | 'backdrop-filter', alone: boolean): number | null {
  const calls = r.value(property);
  const blur = calls.find((p) => p.type === 'call' && p.name === 'blur');
  if (blur?.type !== 'call' || (alone && calls.length > 1)) return null;
  return only(quantity(blur.args[0], r.measures()), 'px') || null;
}

/** What is behind an element, blurred. What else its filter does to it (`saturate()`) the blur of iOS does by itself. */
export const frostIn = (r: Reading): Extract<Paint, { kind: 'frost' }> | null => {
  const blur = blurIn(r, 'backdrop-filter', false);
  if (blur !== null) return { kind: 'frost', blur: round(blur) };
  // `blur(${blur}px)`
  const call = r.value('backdrop-filter').find((part) => part.type === 'call' && part.name === 'blur');
  const [length] = call?.type === 'call' ? call.args : [];
  return length?.type === 'code' && length.unit === 'px' ? { kind: 'frost', blur: length.code } : null;
};

/** A box with nothing in it that is only blurred: its background is all there is to draw. */
export function glowIn(r: Reading): Extract<Paint, { kind: 'glow' }> | null {
  const blur = r.isEmpty() ? blurIn(r, 'filter', true) : null;
  if (blur === null || cutsWords(r)) return null;
  const drawn = r.value('background-image');
  if (onlyWord(drawn) === 'none' || !drawn.length) return { kind: 'glow', blur: round(blur), gradient: null };
  const [[image, ...more] = [], ...others] = byComma(drawn);
  if (image?.type !== 'call' || image.name !== 'linear-gradient' || more.length || others.length) return null;
  const { head, space, lists } = partsOf(r, byComma(image.args));
  const stops = stopsOf(r, lists, space, (place) => only(quantity(place, r.measures()), '%'));
  const to = towards(r, head);
  return stops && to !== null ? { kind: 'glow', blur: round(blur), gradient: { to, ...colourList(stops) } } : null;
}

/** What of a `filter` iOS does not draw by a style, where something around the element does. */
export function filteredIn(r: Reading): Extract<Paint, { kind: 'filter' }> | null {
  return r.value('filter').some((part) => part.type === 'code' || (part.type === 'call' && isDrawnAround(part.name))) ? filterBox(r) : null;
}

/** The same whatever its filter is: `@keyframes` may be all that gives it one. */
export function filterBox(r: Reading): Extract<Paint, { kind: 'filter' }> | null {
  // an app that turned the newer filters on draws them as they are
  if (r.at.part || r.at.element.place?.view.ctx.conversion.project.iosFilters) return null;
  const [width, height] = [sideOf(r, 'width'), sideOf(r, 'height')];
  const among = (is: (side: Length) => boolean): Sides => (is(width) ? (is(height) ? 'both' : 'width') : is(height) ? 'height' : null);
  const [fits, fills] = [among((side) => side !== 'known'), among((side) => side === 'either')];
  return { kind: 'filter', ...(fits ? { fits } : {}), ...(fills ? { fills } : {}) };
}

type Sides = 'width' | 'height' | 'both' | null;

const ENDS = { width: ['left', 'right'], height: ['top', 'bottom'] } as const;
const PICTURE = /^(?:img|video|canvas|svg|iframe)$/;

/**
 * How long a box is along one side: `known` when that hangs on nothing in it, `content` when it is as long as what is in
 * it, and `either` when what is around it may make it longer, or is not known here.
 */
type Length = 'known' | 'content' | 'either';

function sideOf(r: Reading, side: 'width' | 'height'): Length {
  const isOut = /^(?:absolute|fixed)$/.test(r.word('position'));
  const size = r.size(side);
  if (size && 'points' in size) return 'known';
  const around = r.around();
  // a picture has nothing in it that could make it larger
  if (size && (isOut || 'code' in size || PICTURE.test(r.at.element.tag ?? ''))) return 'known';
  const layout = r.at.parent(r.world);
  const beyond = (): Length => (around ? sideOf(around, side) : side === 'width' && layout === 'block' ? 'known' : 'either');
  if (size) return filled(beyond());
  if (/^(?:fit|max|min)-content$/.test(r.word(side))) return 'content';
  if (isOut) return ENDS[side].every((end) => r.size(end)) ? 'known' : 'content';
  const other = side === 'width' ? 'height' : 'width';
  if (onlyWord(r.value('aspect-ratio')) !== 'auto' && r.value('aspect-ratio').length && r.size(other)) return sideOf(r, other);
  if (/^(?:inline|table)/.test(r.word('display'))) return layout === 'block' ? 'content' : 'either';
  // a block is as wide as what it stands in, and as high as what is in it
  if (layout === 'block' || layout === 'stack') return side === 'height' ? (layout === 'block' ? 'content' : 'either') : filled(beyond());
  if ((layout !== 'row' && layout !== 'column') || !around) return 'either';
  if ((layout === 'row') === (side === 'width')) {
    const basis = r.size('flex-basis');
    if ((r.number('flex-grow') ?? 0) === 0) return basis ? 'either' : 'content';
    // `flex: 1` takes a share of what there is, whatever is in it
    return basis && beyond() === 'known' ? 'known' : 'either';
  }
  const own = r.word('align-self');
  return /^(?:normal|stretch|)$/.test(own === 'auto' || own === '' ? around.word('align-items') : own) ? filled(beyond()) : 'content';
}

/** A box that fills one that is as long as its content may be made longer by another in there. */
const filled = (around: Length): Length => (around === 'known' ? 'known' : 'either');

/** `to top right`, `45deg`: degrees from the top, or the corner. */
function towards(r: Reading, head: readonly Part[]): number | readonly [number, number] | null {
  if (!head.length) return 180;
  if (word(head[0]) !== 'to') return head.length === 1 ? only(quantity(head[0], r.measures()), 'deg') : null;
  const sides = head.slice(1).map((p) => word(p));
  const x = sides.includes('right') ? 1 : sides.includes('left') ? -1 : 0;
  const y = sides.includes('bottom') ? 1 : sides.includes('top') ? -1 : 0;
  if (x && y) return [x, y];
  return x ? (x > 0 ? 90 : 270) : y > 0 ? 180 : 0;
}

/** The shape of a `clip-path`: now, when every length in it is points or a share, else as a text the helper works out. */
export function clipIn(r: Reading): Extract<Paint, { kind: 'clip' }> | null {
  const value = r.value('clip-path');
  const [shape] = value;
  // the shape of an element of an SVG (`url(#…)`) is somewhere else
  if (!shape || value.length !== 1 || (shape.type === 'call' ? !/^(?:inset|circle|ellipse|polygon)$/.test(shape.name) : shape.type !== 'code' || shape.unit)) return null;
  const known = shape.type === 'call' ? knownShape(r, shape) : null;
  if (known) return { kind: 'clip', shape: known };
  const text = textOf(r, value);
  return text && { kind: 'clip', shape: t.isStringLiteral(text) ? text.value : text };
}

/** How far in from each side an `inset()` cuts, from the top around: null for any other shape, and for round corners. */
export function insetIn(r: Reading): readonly (string | number)[] | null {
  const [shape, more] = r.value('clip-path');
  if (shape?.type !== 'call' || shape.name !== 'inset' || more || !shape.args.length || shape.args.length > 4) return null;
  const sides = shape.args.map((part) => {
    const at = part.type === 'number' && part.value === 0 ? null : quantity(part, r.measures());
    const [px, share] = [only(at, 'px'), only(at, '%')];
    return part.type === 'number' && part.value === 0 ? 0 : px !== null ? round(px) : share !== null ? `${round(share)}%` : null;
  });
  if (sides.some((side) => side === null)) return null;
  const [top = 0, right = top, bottom = top, left = right] = sides as (string | number)[];
  return [top, right, bottom, left];
}

function knownShape(r: Reading, shape: Extract<Part, { type: 'call' }>): string | null {
  const written: string[] = [];
  for (const part of shape.args) {
    if (part.type === 'comma') written.push(',');
    else if (part.type === 'slash') written.push('/');
    else if (part.type === 'word') written.push(part.text.toLowerCase());
    else if (part.type === 'number' && part.value === 0) written.push('0');
    else {
      const q = quantity(part, r.measures());
      const [px, share] = [only(q, 'px'), only(q, '%')];
      if (px === null && share === null) return null;
      written.push(px !== null ? points(px) : `${round(share ?? 0, 2)}%`);
    }
  }
  return `${shape.name}(${written.join(' ').replace(/ ,/g, ',')})`;
}
