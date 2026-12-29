import * as t from '@babel/types';
import type { Ease, LookAnimation, LookTiming, Span } from '../../plan.js';
import { longhandsOf } from '../css/shorthand.js';
import { sum } from '../css/quantity.js';
import { byComma, onlyWord, printValue, type Part } from '../css/value.js';
import type { Reading } from './reading.js';
import { running, textOf } from './running.js';
import { arithmetic, hasAround, hasCode, isCode, same } from './values.js';

/** How a property moves in one world, and the classes that say so. */
export interface Timing extends LookTiming {
  written: string;
}

/** One entry of `animation-name`, with all that is said of it. */
export type Run = Pick<LookAnimation, 'name' | 'seconds' | 'delay' | 'ease' | 'direction' | 'fill' | 'times'> & { /** its name, where only the running app knows it */ asked: t.Expression | null };

const NO_SIZES = { em: sum('px', 0), rem: 0 };

/** A time in milliseconds as a number of CSS without a unit, so that a sum of times is a sum of numbers. */
function inMilliseconds(part: Part): Part {
  if (part.type === 'call') return { ...part, args: part.args.map(inMilliseconds) };
  if (part.type === 'number') return part.unit === 's' ? { ...part, value: part.value * 1000, unit: '' } : part.unit === 'ms' ? { ...part, unit: '' } : part;
  if (part.type !== 'code' || !part.unit) return part;
  const { code } = part;
  if (part.unit === 'ms') return { type: 'code', code };
  return part.unit === 's' ? { type: 'call', name: 'calc', args: [{ type: 'code', code }, { type: 'sign', text: '*' }, { type: 'number', value: 1000, unit: '' }] } : part;
}

/** What a sum of numbers comes to; null when something in it is only known when the app runs. */
function settled(code: t.Expression): number | null {
  if (t.isNumericLiteral(code)) return code.value;
  if (t.isUnaryExpression(code, { operator: '-' })) {
    const value = settled(code.argument);
    return value === null ? null : -value;
  }
  if (!t.isBinaryExpression(code) || !t.isExpression(code.left)) return null;
  const [a, b] = [settled(code.left), settled(code.right)];
  if (a === null || b === null) return null;
  return code.operator === '*' ? a * b : code.operator === '/' ? a / b : code.operator === '+' ? a + b : code.operator === '-' ? a - b : null;
}

/** The time at one place of a list; `0.3s`, `${i * 100}ms`, `calc(var(--i) * 80ms)`. */
function spanOf(r: Reading, property: string, at: number): Span {
  const [part] = entry(r, property, at);
  if (!part) return 0;
  if (part.type === 'number') return part.unit === 'ms' ? part.value / 1000 : part.value;
  if (hasAround([part])) {
    const made = running(r, property, [part], 'cssTime');
    return isCode(made) ? { code: made.code, isText: false } : 0;
  }
  // `transitionDelay: delay`: a text of CSS, whose unit is in it
  if (part.type === 'code' && !part.unit) return { code: part.code, isText: true };
  const code = arithmetic(inMilliseconds(part), NO_SIZES);
  if (!code) return (r.lose(property, 'this time cannot be worked out here, and counts as none: write it as a number of seconds or milliseconds'), 0);
  const known = settled(code);
  return known === null ? { code, isText: false } : known / 1000;
}

/** Whether a time is more than none, as far as that is known: one that is worked out when the app runs can be. */
const isSome = (span: Span): boolean => typeof span !== 'number' || span > 0;

const sameSpan = (a: Span, b: Span): boolean => (typeof a === 'number' || typeof b === 'number' ? a === b : a.isText === b.isText && same(keyed(a.code), keyed(b.code)));
const sameEase = (a: Ease, b: Ease): boolean => (typeof a === 'string' || typeof b === 'string' ? a === b : same(keyed(a.code), keyed(b.code)));
const keyed = (code: t.Expression): { code: t.Expression; key: string } => ({ code, key: JSON.stringify(code, (name, value: unknown) => (/^(?:loc|start|end|extra|\w*Comments)$/.test(name) ? undefined : value)) });

export const sameTiming = (a: Timing | null, b: Timing | null): boolean => a === b || (!!a && !!b && sameEase(a.ease, b.ease) && a.written === b.written && sameSpan(a.seconds, b.seconds) && sameSpan(a.delay, b.delay));

/** Whether two lists of runs are the same, entry by entry. */
export const sameRuns = (a: readonly Run[], b: readonly Run[]): boolean =>
  a.length === b.length && a.every((run, i) => {
    const other = b[i];
    return !!other && run.name === other.name && (run.asked && other.asked ? same(keyed(run.asked), keyed(other.asked)) : run.asked === other.asked) && sameEase(run.ease, other.ease) && run.times === other.times && run.direction === other.direction && run.fill === other.fill && sameSpan(run.seconds, other.seconds) && sameSpan(run.delay, other.delay);
  });

/** One entry of a list that is as long as another: shorter ones start over. */
function entry(r: Reading, property: string, at: number): readonly Part[] {
  const list = byComma(r.value(property));
  return list[at % (list.length || 1)] ?? [];
}

function easeOf(r: Reading, property: string, at: number): Ease {
  const parts = entry(r, property, at);
  if (hasCode(parts)) {
    const code = textOf(r, parts);
    return code ? { code } : (r.lose(property, 'the curve is put together when the app runs, from parts that cannot be read, and is `ease` here'), 'ease');
  }
  return printValue(parts);
}

/**
 * How the properties of a style that come from some of CSS move; null when they change at once. Beside `opacity 140ms`,
 * `visibility 0s 140ms` only waits for it, so it counts where nothing else moves.
 */
export function timingOf(r: Reading, css: readonly string[]): Timing | null {
  const seen = css.filter((one) => one !== 'visibility');
  return (seen.length && seen.length < css.length ? timingAmong(r, seen) : null) ?? timingAmong(r, css);
}

function timingAmong(r: Reading, css: readonly string[]): Timing | null {
  const list = byComma(r.value('transition-property'));
  if (list.some(hasCode)) return (r.lose('transition-property', 'what moves is only known when the app runs, so it changes at once: name the property'), null);
  // the last entry that names a property is the one that counts
  const at = list.map((one) => onlyWord(one) ?? '').findLastIndex((one) => one === 'all' || css.some((c) => longhandsOf(one).includes(c)));
  if (at === -1) return null;
  const [seconds, delay] = [spanOf(r, 'transition-duration', at), spanOf(r, 'transition-delay', at)];
  if (typeof seconds === 'number' && (seconds < 0 || (typeof delay === 'number' ? seconds + delay <= 0 : !seconds && !isSome(delay)))) return null;
  const written = [...new Set(['transition-property', 'transition-duration'].flatMap((one) => r.winner(one)?.applied.written ?? []))].join(' ');
  return { seconds, delay, ease: easeOf(r, 'transition-timing-function', at), written };
}

/** Whether one of the animations of an element, counted from the first, stands still where it is. */
export const isPausedAt = (r: Reading, at: number): boolean => onlyWord(entry(r, 'animation-play-state', at)) === 'paused';

/** Whether an animation of an element stands still where it is (`animation-play-state`). */
export function isPaused(r: Reading, name: string): boolean {
  const at = byComma(r.value('animation-name')).findIndex(([first]) => (first?.type === 'word' || first?.type === 'string') && first.text === name);
  return at !== -1 && isPausedAt(r, at);
}

/** The animations of an element, also those that stand still. `areNamed`: `@keyframes` are made when the app runs, and can be asked for by a name that is only known then. */
export function runsOf(r: Reading, areNamed = false): Run[] {
  return byComma(r.value('animation-name')).flatMap((list, at): Run[] => {
    const [first] = list;
    const asked = areNamed && hasCode(list) ? textOf(r, list) : null;
    if (first?.type === 'code' && !asked) return (r.lose('animation-name', 'which @keyframes run is only known when the app runs, so none do: pick the name by a condition instead'), []);
    const name = asked ? 'asked' : first?.type === 'string' || first?.type === 'word' ? first.text : '';
    if (!name || name === 'none') return [];
    const seconds = spanOf(r, 'animation-duration', at);
    if (!isSome(seconds)) return [];
    const [times] = entry(r, 'animation-iteration-count', at);
    return [{
      name, asked, seconds,
      delay: spanOf(r, 'animation-delay', at),
      ease: easeOf(r, 'animation-timing-function', at),
      times: times?.type === 'number' ? times.value : 'infinite',
      direction: (onlyWord(entry(r, 'animation-direction', at)) ?? 'normal') as Run['direction'],
      fill: (onlyWord(entry(r, 'animation-fill-mode', at)) ?? 'none') as Run['fill'],
    }];
  });
}
