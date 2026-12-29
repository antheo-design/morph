import { cloneElement, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { LinearGradient, RadialGradient } from 'react-native-svg';
import { stops } from './element-svg';

type Way = { spreadMethod?: string };
type Place = string | number | undefined;
type Colours = ReactElement<{ offset?: Place }>;

/** How many times the colours are drawn again on each side: more than fit over any shape that is filled with them. */
const TIMES = 8;

const shareOf = (value: Place): number => (typeof value === 'string' && value.trim().endsWith('%') ? parseFloat(value) / 100 : Number(value ?? 0)) || 0;
const isInShares = (value: Place): boolean => String(value).trim().endsWith('%');

/** The colours one time after the other from `first` on, every second time the other way round for `reflect`, over one longer line. */
function again(children: ReactNode, first: number, times: number, reflects: boolean): Colours[] {
  const own = stops(children).filter((stop): stop is Colours => isValidElement(stop));
  return Array.from({ length: times }, (_, i) => {
    const isBack = reflects && Math.abs(first + i) % 2 === 1;
    const list = isBack ? [...own].reverse() : own;
    return list.map((stop, n) => {
      const at = Math.min(1, Math.max(0, shareOf(stop.props.offset)));
      return cloneElement(stop, { key: `${i}-${n}`, offset: (i + (isBack ? 1 - at : at)) / times });
    });
  }).flat();
}

/** `<linearGradient spreadMethod="reflect">`: react-native-svg draws a gradient once and goes on with its last colour, so the line is made longer. */
export function LinearSpread({ spreadMethod, children, x1, y1, x2, y2, ...props }: ComponentProps<typeof LinearGradient> & Way): ReactNode {
  if (spreadMethod !== 'reflect' && spreadMethod !== 'repeat') return <LinearGradient {...{ x1, y1, x2, y2 }} {...props}>{children}</LinearGradient>;
  const longer = (from: Place = 0, to: Place = 0): [Place, Place] => {
    const isShare = isInShares(from) || isInShares(to);
    // nothing is nothing in either measure; a number beside a share is one of the box, where 1 is all of it
    const [a = 0, b = 0] = [from, to].map((place) => (parseFloat(String(place)) || 0) * (isShare && !isInShares(place) ? 100 : 1));
    return [a - (b - a) * TIMES, b + (b - a) * TIMES].map((place) => (isShare ? `${place}%` : place)) as [Place, Place];
  };
  const [left, right] = longer(x1, x2 ?? '100%');
  const [top, bottom] = longer(y1, y2);
  return <LinearGradient {...props} x1={left} x2={right} y1={top} y2={bottom}>{again(children, -TIMES, 2 * TIMES + 1, spreadMethod === 'reflect')}</LinearGradient>;
}

/** The same for `<radialGradient>`, whose circle is made larger. */
export function RadialSpread({ spreadMethod, children, r, rx, ry, ...props }: ComponentProps<typeof RadialGradient> & Way): ReactNode {
  if (spreadMethod !== 'reflect' && spreadMethod !== 'repeat') return <RadialGradient {...{ r, rx, ry }} {...props}>{children}</RadialGradient>;
  const wider = (radius: Place): Place => (radius === undefined ? undefined : `${parseFloat(String(radius)) * TIMES}${isInShares(radius) ? '%' : ''}`);
  return <RadialGradient {...props} r={wider(r ?? (rx === undefined && ry === undefined ? '50%' : undefined))} rx={wider(rx)} ry={wider(ry)}>{again(children, 0, TIMES, spreadMethod === 'reflect')}</RadialGradient>;
}
