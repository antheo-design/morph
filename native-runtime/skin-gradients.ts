import { BlendMode, ClipOp, FilterMode, Skia, TileMode, type SkCanvas, type SkMatrix, type SkRect, type SkShader } from '@shopify/react-native-skia';
import { gradientOf, parts, shareAndPoints, type Gradient } from './look-css';
import type { Drawing, OwnSize } from './picture-data';

/** The gradients and pictures of a `background`, the first on top, each of the others a list as CSS has it. */
export interface Backdrop {
  image: string;
  size?: string;
  position?: string;
  repeat?: string;
  /** the box a layer is laid out in, and the one it is cut to */
  origin?: string;
  clip?: string;
  /** `color-dodge, normal`: how each mixes with what is under it, and the colour under all of them */
  blend?: string;
  color?: string;
}

const BLENDS: Readonly<Record<string, BlendMode | undefined>> = {
  multiply: BlendMode.Multiply, screen: BlendMode.Screen, overlay: BlendMode.Overlay, darken: BlendMode.Darken, lighten: BlendMode.Lighten,
  'color-dodge': BlendMode.ColorDodge, 'color-burn': BlendMode.ColorBurn, 'hard-light': BlendMode.HardLight, 'soft-light': BlendMode.SoftLight,
  difference: BlendMode.Difference, exclusion: BlendMode.Exclusion, hue: BlendMode.Hue, saturation: BlendMode.Saturation, color: BlendMode.Color, luminosity: BlendMode.Luminosity,
};

/** Top, right, bottom, left. */
export type Sides = readonly [number, number, number, number];

/** The box from the outside of its border, and its corners as `[x, y]` from the top left on, clockwise. */
export interface Room {
  width: number;
  height: number;
  border: Sides;
  padding: Sides;
  corners: readonly (readonly [number, number])[];
  /** its border is clear, so that a background shows through it; otherwise nothing is drawn there */
  isUnder?: boolean;
}

type Rgba = [number, number, number, number];
interface Stop {
  colour: Rgba;
  at: number;
}

/** A length in a room: `50%`, `calc(100% - 4px)`. Null for a word. */
function lengthIn(text: string | undefined, room: number): number | null {
  const made = text === undefined ? null : shareAndPoints(text);
  return made && made.reduce((all, { value, unit }) => all + (unit === '%' ? (value / 100) * room : value), 0);
}

/** `left 4px top`, `50% 0`, `bottom`: how far something goes to the right and down, where `width` and `height` are what is left for it. */
function placeIn(words: readonly string[], width: number, height: number): [number, number] {
  let [x, y]: [number | null, number | null] = [null, null];
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? '';
    // `right 10px` counts from that side, and only where both sides are named
    const beside = words.length > 2 ? lengthIn(words[i + 1], /^(?:left|right)$/.test(word) ? width : height) : null;
    if (/^(?:left|right|top|bottom)$/.test(word)) {
      const by = beside ?? 0;
      if (beside !== null) i++;
      if (word === 'left' || word === 'right') x = word === 'left' ? by : width - by;
      else y = word === 'top' ? by : height - by;
    } else if (word === 'center') {
      if (x === null && !/^(?:left|right)$/.test(words[i + 1] ?? '')) x = width / 2;
      else y ??= height / 2;
    } else if (x === null && i === 0) x = lengthIn(word, width);
    else y ??= lengthIn(word, height);
  }
  return [x ?? width / 2, y ?? height / 2];
}

/** The stops as shares of a line that is so long; those without a place spread between their neighbours, and none before the last one. */
function placed({ stops }: Gradient, line: number): Stop[] {
  const at = stops.map((stop): number | null => {
    if (stop.at === null) return null;
    const value = Number.parseFloat(stop.at);
    return stop.at.endsWith('%') ? value / 100 : stop.at.endsWith('deg') ? value / 360 : line > 0 ? value / line : 0;
  });
  at[0] ??= 0;
  at[at.length - 1] ??= 1;
  let least = -Infinity;
  for (const [i, one] of at.entries()) if (one !== null) at[i] = least = Math.max(least, one);
  for (let i = 1; i < at.length; i++) {
    if (at[i] !== null) continue;
    const next = at.findIndex((one, k) => k > i && one !== null);
    const [low, high] = [at[i - 1] ?? 0, at[next] ?? 1];
    for (let k = i; k < next; k++) at[k] = low + ((high - low) * (k - i + 1)) / (next - i + 1);
  }
  return stops.map((stop, i) => ({ colour: Array.from(Skia.Color(stop.colour)) as Rgba, at: at[i] ?? 0 }));
}

/** The colour at a place, mixed as CSS does: what cannot be seen has no say in the tone. */
function colourAt(stops: readonly Stop[], at: number): Rgba {
  const after = stops.findIndex((stop) => stop.at > at);
  const [to, from] = [stops[after], stops[after - 1]];
  if (!to) return stops[stops.length - 1]?.colour ?? [0, 0, 0, 0];
  if (!from) return to.colour;
  const share = (at - from.at) / (to.at - from.at);
  const alpha = from.colour[3] + (to.colour[3] - from.colour[3]) * share;
  const mixed = [0, 1, 2].map((i) => (alpha ? ((from.colour[i] ?? 0) * from.colour[3] * (1 - share) + (to.colour[i] ?? 0) * to.colour[3] * share) / alpha : 0));
  return [mixed[0] ?? 0, mixed[1] ?? 0, mixed[2] ?? 0, alpha];
}

/** The stops between 0 and 1 alone. */
function inside(stops: readonly Stop[]): Stop[] {
  const kept = stops.filter(({ at }) => at >= 0 && at <= 1);
  return [...(kept[0]?.at === 0 ? [] : [{ colour: colourAt(stops, 0), at: 0 }]), ...kept, ...(kept[kept.length - 1]?.at === 1 ? [] : [{ colour: colourAt(stops, 1), at: 1 }])];
}

/** One turn of a pattern again and again, from 0 to 1. */
function repeated(stops: readonly Stop[]): Stop[] {
  const [first, last] = [stops[0]?.at ?? 0, stops[stops.length - 1]?.at ?? 1];
  const one = last - first;
  // finer than anybody could see
  if (one < 0.001) return [{ colour: colourAt(stops, last), at: 0 }, { colour: colourAt(stops, last), at: 1 }];
  const all: Stop[] = [];
  for (let turn = Math.floor(-first / one); first + turn * one < 1; turn++) all.push(...stops.map((stop) => ({ ...stop, at: stop.at + turn * one })));
  return inside(all);
}

const PREMULTIPLIED = 1;
const coloursOf = (stops: readonly Stop[]) => stops.map(({ colour }) => Float32Array.from(colour));
const about = (x: number, y: number, change: (matrix: SkMatrix) => void): SkMatrix => {
  const matrix = Skia.Matrix();
  matrix.translate(x, y);
  change(matrix);
  matrix.translate(-x, -y);
  return matrix;
};

function linear(gradient: Gradient, repeats: boolean, width: number, height: number): SkShader {
  const { direction } = gradient;
  const has = (side: string): boolean => direction.includes(side);
  const [across, down] = [Number(has('right')) - Number(has('left')), Number(has('bottom')) - Number(has('top'))];
  // towards a corner, the line stands on the one between the two others
  const turn = direction[0] === 'to' ? Math.atan2(across * (down ? height : 1), -down * (across ? width : 1)) : ((direction[0] === undefined ? 180 : Number.parseFloat(direction[0])) * Math.PI) / 180;
  const [x, y] = [Math.sin(turn), -Math.cos(turn)];
  const line = Math.abs(width * x) + Math.abs(height * y);
  const stops = placed(gradient, line);
  const low = stops[0]?.at ?? 0;
  const high = Math.max(low + 0.0001, stops[stops.length - 1]?.at ?? 1);
  const point = (at: number) => Skia.Point(width / 2 + x * line * (at - 0.5), height / 2 + y * line * (at - 0.5));
  return Skia.Shader.MakeLinearGradient(point(low), point(high), coloursOf(stops), stops.map(({ at }) => (at - low) / (high - low)), repeats ? TileMode.Repeat : TileMode.Clamp, undefined, PREMULTIPLIED);
}

function radial(gradient: Gradient, repeats: boolean, width: number, height: number): SkShader {
  const { direction } = gradient;
  const at = direction.indexOf('at');
  const [x, y] = placeIn(at === -1 ? ['center'] : direction.slice(at + 1), width, height);
  const head = at === -1 ? direction : direction.slice(0, at);
  const sizes = head.filter((word) => !/^(?:circle|ellipse|closest-|farthest-)/.test(word));
  const extent = head.find((word) => /^(?:closest|farthest)-/.test(word)) ?? 'farthest-corner';
  const reach = extent.startsWith('closest') ? Math.min : Math.max;
  const [sideX, sideY] = [reach(Math.abs(x), Math.abs(width - x)), reach(Math.abs(y), Math.abs(height - y))];
  const isCircle = head.includes('circle') || sizes.length === 1;
  const toCorner = extent.endsWith('corner');
  const own = [lengthIn(sizes[0], width), lengthIn(sizes[1] ?? sizes[0], height)];
  const circle = toCorner ? Math.hypot(sideX, sideY) : reach(sideX, sideY);
  const far = toCorner ? Math.SQRT2 : 1;
  const across = Math.max(0.01, own[0] ?? (isCircle ? circle : sideX * far));
  const down = Math.max(0.01, own[1] ?? (isCircle ? circle : sideY * far));
  const stops = placed(gradient, across);
  const matrix = about(x, y, (m) => void m.scale(1, down / across));
  const [low, high] = [stops[0]?.at ?? 0, stops[stops.length - 1]?.at ?? 1];
  if (repeats && low >= 0 && high - low > 0.001) return Skia.Shader.MakeTwoPointConicalGradient(Skia.Point(x, y), low * across, Skia.Point(x, y), high * across, coloursOf(stops), stops.map(({ at: one }) => (one - low) / (high - low)), TileMode.Repeat, matrix, PREMULTIPLIED);
  // the last place may lie beyond the edge of the shape
  const end = Math.max(0.0001, high);
  const drawn = inside(stops.map((stop) => ({ ...stop, at: stop.at / end })));
  return Skia.Shader.MakeRadialGradient(Skia.Point(x, y), across * end, coloursOf(drawn), drawn.map(({ at: one }) => one), TileMode.Clamp, matrix, PREMULTIPLIED);
}

function conic(gradient: Gradient, repeats: boolean, width: number, height: number): SkShader {
  const { direction } = gradient;
  const from = direction.indexOf('from');
  const at = direction.indexOf('at');
  const [x, y] = placeIn(at === -1 ? ['center'] : direction.slice(at + 1, from > at ? from : undefined), width, height);
  const turn = from === -1 ? 0 : Number.parseFloat(direction[from + 1] ?? '0');
  const stops = placed(gradient, 0);
  const drawn = repeats ? repeated(stops) : inside(stops);
  // Skia begins at three o'clock, and CSS at twelve
  return Skia.Shader.MakeSweepGradient(x, y, coloursOf(drawn), drawn.map(({ at: one }) => one), TileMode.Clamp, about(x, y, (m) => void m.rotate(((turn - 90) * Math.PI) / 180)), PREMULTIPLIED);
}

const KINDS = { linear, radial, conic };

const inset = ({ x, y, width, height }: SkRect, [top, right, bottom, left]: Sides): SkRect => Skia.XYWHRect(x + left, y + top, Math.max(0, width - left - right), Math.max(0, height - top - bottom));

/** The address in a layer that is a picture: `url("a.png")`. Null for any other. */
export function addressIn(layer: string): string | null {
  const [, said] = /^url\(\s*([^]*?)\s*\)$/i.exec(layer.trim()) ?? [];
  if (said === undefined) return null;
  if (!/^(["'])[^]*\1$/.test(said)) return said || null;
  const inside = said.slice(1, -1);
  // the compiler writes an address it knows as JavaScript writes a text
  if (said.startsWith('"') && inside.includes('\\')) {
    try {
      return String(JSON.parse(said)) || null;
    } catch {
      // it was put together when the app ran
    }
  }
  return inside.replace(/\\(.)/g, '$1') || null;
}

/** The addresses of all pictures in a background. */
export const addressesIn = (image: string): string[] => [...new Set(parts(image, ',').flatMap((layer) => addressIn(layer) ?? []))];

/** A gradient has no size of its own, so it takes all the room. */
const NO_SIZE: OwnSize = { width: null, height: null, ratio: null };

/** `background-size`: how large a layer is drawn in its room. */
function sizeIn([wide = 'auto', high = 'auto']: readonly string[], own: OwnSize, room: SkRect): [number, number] {
  const { ratio } = own;
  const within = (covers: boolean): [number, number] => {
    if (!ratio) return [room.width, room.height];
    const width = covers ? Math.max(room.width, room.height * ratio) : Math.min(room.width, room.height * ratio);
    return [width, width / ratio];
  };
  if (wide === 'cover' || wide === 'contain') return within(wide === 'cover');
  const [width, height] = [lengthIn(wide, room.width), lengthIn(high, room.height)];
  if (width !== null && height !== null) return [width, height];
  if (width !== null) return [width, ratio ? width / ratio : (own.height ?? room.height)];
  if (height !== null) return [ratio ? height * ratio : (own.width ?? room.width), height];
  if (ratio && !own.width && !own.height) return within(false);
  return [own.width ?? room.width, own.height ?? room.height];
}

/** Draws the layers of a background, the last one first. A picture that is not there yet, or cannot be read, is left out. */
export function drawBackdrop(canvas: SkCanvas, { image, size = 'auto', position = '0% 0%', repeat = 'repeat', origin = 'padding-box', clip = 'border-box', blend, color }: Backdrop, room: Room, pictures?: ReadonlyMap<string, Drawing>): void {
  const border = Skia.XYWHRect(0, 0, room.width, room.height);
  const padding = inset(border, room.border);
  const boxes: { readonly [name: string]: SkRect } = { 'border-box': border, 'padding-box': padding, 'content-box': inset(padding, room.padding) };
  const layers = parts(image, ',');
  const of = (list: string, i: number): string[] => {
    const all = parts(list, ',');
    return parts(all[i % all.length] ?? '', ' ');
  };
  const cornersIn = (cut: SkRect) => {
    const corner = (at: number, side: number, end: number) => {
      const [a, b] = room.corners[at] ?? [0, 0];
      return Skia.Point(Math.max(0, a - side), Math.max(0, b - end));
    };
    const [t, r, b, l] = [cut.y, room.width - cut.x - cut.width, room.height - cut.y - cut.height, cut.x];
    return { rect: cut, topLeft: corner(0, l, t), topRight: corner(1, r, t), bottomRight: corner(2, r, b), bottomLeft: corner(3, l, b) };
  };
  const seenIn = (box: SkRect): SkRect => (box === border && room.isUnder === false ? padding : box);
  // the layers mix with each other and with their colour, and with nothing behind the element
  if (blend) canvas.saveLayer();
  if (blend && color) {
    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    paint.setColor(Skia.Color(color));
    canvas.drawRRect(cornersIn(seenIn(boxes[of(clip, layers.length - 1)[0] ?? ''] ?? border)), paint);
  }
  for (let i = layers.length - 1; i >= 0; i--) {
    const gradient = gradientOf(layers[i] ?? '');
    const picture = gradient ? undefined : pictures?.get(addressIn(layers[i] ?? '') ?? '');
    if (!gradient && !picture) continue;
    const within = boxes[of(origin, i)[0] ?? ''] ?? padding;
    const cut = seenIn(boxes[of(clip, i)[0] ?? ''] ?? border);
    const [width, height] = sizeIn(of(size, i), picture?.size ?? NO_SIZE, within);
    if (width <= 0 || height <= 0 || cut.width <= 0 || cut.height <= 0) continue;
    const [left, top] = placeIn(of(position, i), within.width - width, within.height - height);
    const [x, y] = [within.x + left, within.y + top];
    const tile = Skia.XYWHRect(0, 0, width, height);
    const fill = (on: SkCanvas): void => {
      if (picture) return picture.draw(on, width, height);
      if (!gradient) return;
      const paint = Skia.Paint();
      paint.setAntiAlias(true);
      paint.setShader(KINDS[gradient.name.replace(/^repeating-|-gradient$/g, '') as keyof typeof KINDS](gradient, gradient.name.startsWith('repeating-'), width, height));
      on.drawRect(tile, paint);
    };
    canvas.save();
    canvas.clipRRect(cornersIn(cut), ClipOp.Intersect, true);
    const mode = blend ? BLENDS[of(blend, i)[0] ?? ''] : undefined;
    if (mode !== undefined) {
      const mixed = Skia.Paint();
      mixed.setBlendMode(mode);
      canvas.saveLayer(mixed);
    }
    const [alongX, alongY] = ((words): [boolean, boolean] => {
      const [a = 'repeat', c = a] = words;
      return a === 'repeat-x' ? [true, false] : a === 'repeat-y' ? [false, true] : [a !== 'no-repeat', c !== 'no-repeat'];
    })(of(repeat, i));
    const covers = x <= cut.x && y <= cut.y && x + width >= cut.x + cut.width && y + height >= cut.y + cut.height;
    if (covers || (!alongX && !alongY)) {
      canvas.translate(x, y);
      fill(canvas);
    } else {
      const recorder = Skia.PictureRecorder();
      fill(recorder.beginRecording(tile));
      const matrix = Skia.Matrix();
      matrix.translate(x, y);
      const tiled = Skia.Paint();
      tiled.setShader(recorder.finishRecordingAsPicture().makeShader(alongX ? TileMode.Repeat : TileMode.Decal, alongY ? TileMode.Repeat : TileMode.Decal, FilterMode.Linear, matrix, tile));
      canvas.drawRect(cut, tiled);
    }
    if (mode !== undefined) canvas.restore();
    canvas.restore();
  }
  if (blend) canvas.restore();
}
