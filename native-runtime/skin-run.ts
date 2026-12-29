import { Skia } from '@shopify/react-native-skia';
import { curveOf, shareAt, type RunTimes } from './look-times';

/** `@keyframes` that turn the angle or move the stops of a gradient: its text at each of their points. */
export interface PaintRun extends RunTimes {
  name: string;
  steps: readonly { at: number; image: string; /** the curve from there on */ ease?: string }[];
}

/** What of a gradient has a value between two others: a colour, or a number whatever its unit is. */
const VALUES = /#[\da-f]{3,8}\b|rgba?\([^)]*\)|-?(?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?/gi;

const isColour = (text: string): boolean => /^(?:#|rgb)/i.test(text);

/** A colour between two others, as CSS mixes them: what cannot be seen has no say in the tone. */
function colourBetween(from: string, to: string): (along: number) => string {
  const [a, b] = [Array.from(Skia.Color(from)), Array.from(Skia.Color(to))];
  return (along) => {
    const alpha = (a[3] ?? 1) * (1 - along) + (b[3] ?? 1) * along;
    const tone = [0, 1, 2].map((i) => (alpha ? ((a[i] ?? 0) * (a[3] ?? 1) * (1 - along) + (b[i] ?? 0) * (b[3] ?? 1) * along) / alpha : 0));
    return `rgba(${tone.map((one) => Math.round(one * 255)).join(', ')}, ${Math.round(alpha * 1000) / 1000})`;
  };
}

/** One text on its way to another. Two that are not made alike have nothing between them, and change half way. */
export function textBetween(from: string, to: string): (along: number) => string {
  const [a, b] = [from.match(VALUES) ?? [], to.match(VALUES) ?? []];
  const frame = from.split(VALUES);
  const isAlike = frame.join('\0') === to.split(VALUES).join('\0') && a.every((one, i) => isColour(one) === isColour(b[i] ?? ''));
  if (!isAlike) return (along) => (along < 0.5 ? from : to);
  const between = a.map((one, i): string | ((along: number) => string) => {
    const other = b[i] ?? one;
    if (one === other) return one;
    if (isColour(one)) return colourBetween(one, other);
    const [low, high] = [Number(one), Number(other)];
    return (along) => String(Math.round((low + (high - low) * along) * 1e4) / 1e4);
  });
  return (along) => frame.map((text, i) => text + (typeof between[i] === 'function' ? between[i](along) : (between[i] ?? ''))).join('');
}

/** The background after some time; `rest` is the one without the animation, which shows before and after it. */
export function imageOf(run: PaintRun, rest: string): (clock: number) => string {
  const ways = run.steps.slice(1).flatMap((to, i) => {
    const from = run.steps[i];
    return from ? [{ start: from.at, end: to.at, ease: curveOf(from.ease ?? run.ease ?? 'ease'), between: textBetween(from.image, to.image) }] : [];
  });
  return (clock) => {
    const share = shareAt(run, clock);
    const way = share === null ? undefined : (ways.find(({ start, end }) => share >= start && share < end) ?? ways[ways.length - 1]);
    if (share === null || !way) return rest;
    return way.between(way.end > way.start ? way.ease((share - way.start) / (way.end - way.start)) : 1);
  };
}

/** Whether nothing more comes after some time. */
export const isOver = ({ duration, delay = 0, times = 1 }: PaintRun, clock: number): boolean => times !== 'infinite' && clock > delay + duration * times;

/**
 * The steps of an animation in which a number goes another way than straight from one end to the other, as one does that
 * hangs on the sine of an angle: `image` with a mark (`§`) for each number that moves, and those numbers all along the way.
 */
export const bent = (image: string, numbers: readonly (readonly number[])[]): PaintRun['steps'] => {
  const text = image.split('§');
  return numbers.map((own, i) => ({ at: i / (numbers.length - 1), image: text.map((part, k) => part + (own[k] ?? '')).join('') }));
};
