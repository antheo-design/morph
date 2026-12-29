import { cubicBezier, linear, type EasingFunction } from './motion-ease';

/** When an animation of CSS runs. Times are in milliseconds, curves are written as in CSS. */
export interface RunTimes {
  duration: number;
  delay?: number;
  ease?: string;
  times?: number | 'infinite';
  direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  fill?: 'none' | 'forwards' | 'backwards' | 'both';
  /** it stands where it is for as long as this holds */
  paused?: boolean;
}

/** `steps(4, jump-start)`: as many stairs, with or without one at each end. */
function stairs(count: number, jump: string): EasingFunction {
  const first = /^(?:jump-start|start|jump-both)$/.test(jump) ? 1 : 0;
  const all = Math.max(1, count + (jump === 'jump-both' ? 1 : jump === 'jump-none' ? -1 : 0));
  return (p) => {
    'worklet';
    return p >= 1 ? 1 : Math.min(1, (Math.floor(p * count) + first) / all);
  };
}

/** `linear(0, 0.5 20%, 1)`: straight lines between places; a place that is not said lies in the middle of its neighbours. */
function lines(inside: string): EasingFunction {
  const points = inside.split(',').flatMap((one) => {
    const words = one.trim().split(/\s+/);
    const y = Number(words.find((word) => !word.endsWith('%')) ?? 0);
    const at = words.filter((word) => word.endsWith('%')).map((word) => parseFloat(word) / 100);
    return at.length ? at.map((x): [number | null, number] => [x, y]) : [[null, y] as [number | null, number]];
  });
  const known = points.map(([x], i) => x ?? (i === 0 ? 0 : i === points.length - 1 ? 1 : null));
  const xs = known.map((x, i): number => {
    if (x !== null) return x;
    let [before, after] = [i - 1, i + 1];
    while (known[before] === null) before -= 1;
    while (known[after] === null) after += 1;
    const [from, to] = [known[before] ?? 0, known[after] ?? 1];
    return from + ((to - from) * (i - before)) / (after - before);
  });
  const ys = points.map(([, y]) => y);
  return (p) => {
    'worklet';
    let i = 1;
    while (i < xs.length - 1 && (xs[i] ?? 1) < p) i += 1;
    const [x, y, nextX, nextY] = [xs[i - 1] ?? 0, ys[i - 1] ?? 0, xs[i] ?? 1, ys[i] ?? 1];
    return nextX === x ? nextY : y + ((nextY - y) * (p - x)) / (nextX - x);
  };
}

/** A curve as CSS writes it. What is no curve is `ease`, which CSS takes when nothing is said. */
export function curveOf(text: string): EasingFunction {
  const [, name = text, inside = ''] = /^([a-z-]+)\((.*)\)$/.exec(text.trim()) ?? [];
  const parts = inside.split(',').map((part) => part.trim());
  if (name === 'linear') return inside ? lines(inside) : linear;
  if (name === 'step-start' || name === 'step-end') return stairs(1, name.slice('step-'.length));
  if (name === 'steps') return stairs(Number(parts[0]) || 1, parts[1] ?? 'end');
  const named: { [name: string]: readonly [number, number, number, number] } = { 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };
  const [a = 0.25, b = 0.1, c = 0.25, d = 1] = name === 'cubic-bezier' ? parts.map(Number) : (named[name] ?? []);
  return cubicBezier(a, b, c, d);
}

/** How far an animation is on its way from 0 to 1 after some time; null when it does nothing then. */
export function shareAt({ duration, delay = 0, times: count = 1, direction = 'normal', fill = 'none' }: Pick<RunTimes, 'duration' | 'delay' | 'times' | 'direction' | 'fill'>, clock: number): number | null {
  'worklet';
  const past = clock - delay;
  const all = count === 'infinite' ? Infinity : count;
  if (past < 0 && fill !== 'backwards' && fill !== 'both') return null;
  const isOver = duration <= 0 ? past >= 0 && count !== 'infinite' : past >= duration * all;
  if (isOver && fill !== 'forwards' && fill !== 'both') return null;
  const rounds = isOver ? all : duration <= 0 ? 0 : Math.max(0, past) / duration;
  // the end of the last round is its end, and not the start of another
  const round = isOver && rounds > 0 && rounds % 1 === 0 ? rounds - 1 : Math.floor(rounds);
  const share = rounds - round;
  const isBack = direction === 'reverse' || (direction !== 'normal' && (round % 2 === 1) === (direction === 'alternate'));
  return isBack ? 1 - share : share;
}
