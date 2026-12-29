import * as t from '@babel/types';
import { generate } from '../../../../analyzer/parse.js';
import { isOut, layoutAround, loseMixed, Mixed, SIZES } from './box.js';
import { minus, plus, pointsOf, shareOf, type Split, type Term } from './linear.js';
import type { Reading } from './reading.js';
import { codeValue, isCode, type NativeValue, type Plain } from './values.js';

/**
 * `width: calc(50% - 8px)`: a phone has a share or points for a size, and cannot add the two. A box around the element
 * can: it is half as wide as what is around it, keeps 8 points of that free inside, and takes them back with a margin of
 * as many, so that the element is as large as it says and what is beside it stands where it stands on the web. What is
 * told to that box (native-runtime/look-spare.tsx) is worked out here.
 */

type Axis = 'x' | 'y';
type Name = keyof typeof SIZES;
const AXES: Readonly<Record<Axis, readonly Name[]>> = { x: ['width', 'min-width', 'max-width'], y: ['height', 'min-height', 'max-height'] };
const EDGES = { x: ['left', 'right'], y: ['top', 'bottom'] } as const;

const camel = (name: string): string => name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
const alike = (a: Term, b: Term): boolean => (typeof a === 'number' || typeof b === 'number' ? typeof a === typeof b && Math.abs((a as number) - (b as number)) < 0.01 : generate(a).code === generate(b).code);

function sizesOf(r: Reading, axis: Axis): Map<Name, NativeValue | Mixed> {
  const around = isOut(r) ? '' : layoutAround(r);
  const names: Name[] = [...AXES[axis], ...(around === (axis === 'x' ? 'row' : 'column') ? (['flex-basis'] as const) : [])];
  return new Map(names.flatMap((name) => {
    const made = SIZES[name](r);
    return made === undefined ? [] : [[name, made] as const];
  }));
}

/** Whether the element says a size that is a share with points added. */
export const hasMixed = (r: Reading): boolean => (['x', 'y'] as const).some((axis) => [...sizesOf(r, axis).values()].some((made) => made instanceof Mixed));

/** What the padding and the edges of a box add to a size that does not count them in; null where that is not known. */
function edgesOf(r: Reading, axis: Axis): number | null {
  if (r.word('box-sizing') !== 'content-box') return 0;
  const taken = EDGES[axis].flatMap((side) => [r.winner(`padding-${side}`) ? r.points(`padding-${side}`) : 0, r.winner(`border-${side}-width`) && !/^(?:none|hidden|)$/.test(r.word(`border-${side}-style`)) ? r.points(`border-${side}-width`) : 0]);
  return taken.some((one) => one === null) ? null : (taken as number[]).reduce((a, b) => a + b, 0);
}

const marginOf = (r: Reading, side: string): unknown => {
  const size = r.winner(`margin-${side}`) ? r.size(`margin-${side}`) : null;
  return size && !('points' in size || 'code' in size) ? 'a share' : 0;
};

/** How much of the box around is kept free on one axis, and the shares that box is told; null where no single box makes up for all that is said. */
function freed(r: Reading, axis: Axis): { free: Term; shares: [Name, Term][] } | null {
  const sizes = sizesOf(r, axis);
  let mixed = [...sizes].flatMap(([name, made]): [Name, Split][] => (made instanceof Mixed ? [[name, made.of]] : []));
  const [size, most] = AXES[axis].filter((name) => !name.startsWith('min'));
  const whole = size ? sizes.get(size) : undefined;
  const limit = mixed.find(([name]) => name === most)?.[1];
  // `width: 100%; max-width: calc(100% - 2rem)`: it is never more than the second, and always that
  const isLimited = !!size && !!limit && typeof whole === 'string' && typeof limit.share === 'number' && typeof limit.points === 'number' && limit.points <= 0 && limit.share <= Number.parseFloat(whole);
  if (isLimited) mixed = [...mixed.filter(([name]) => name !== most), [size, limit]];
  const [first] = mixed;
  const edges = edgesOf(r, axis);
  // what it takes back is one of its margins, in points
  if (EDGES[axis].every((side) => typeof marginOf(r, side) === 'string')) return null;
  if (!first || edges === null || mixed.some(([, { points }]) => !alike(points, first[1].points))) return null;
  // another share would be taken of the box with what it keeps free, which only matters where it is the one that counts
  const { share, points } = first[1];
  const isIdle = (name: Name, other: number): boolean => typeof share === 'number' && typeof points === 'number' && (name === most ? other >= share && points <= 0 : name !== size && name !== 'flex-basis' && other <= share && points >= 0);
  const isOther = ([name, made]: [Name, NativeValue | Mixed]): boolean => {
    if (made instanceof Mixed || (isLimited && name === size)) return false;
    if (typeof made !== 'string') return isCode(made);
    const other = Number.parseFloat(made);
    return made !== 'auto' && other !== 0 && !isIdle(name, other);
  };
  if ([...sizes].some(isOther)) return null;
  return { free: minus(0, plus(first[1].points, edges)), shares: mixed.map(([name, { share }]) => [name, share]) };
}

/** `{ x: 8, width: '50%' }`: what the box around the element is told; undefined where it needs none. */
export function spare(r: Reading): NativeValue | undefined {
  const told: [string, NativeValue][] = [];
  for (const axis of ['x', 'y'] as const) {
    const sizes = sizesOf(r, axis);
    const mixed = [...sizes].flatMap(([name, made]) => (made instanceof Mixed ? [name] : []));
    if (!mixed.length) continue;
    const found = freed(r, axis);
    if (!found) {
      for (const name of mixed) loseMixed(r, name);
      continue;
    }
    const said = (value: string | number | t.Expression): NativeValue => (typeof value === 'object' ? codeValue(value) : value);
    told.push([axis, said(pointsOf(found.free))], ...found.shares.map(([name, share]): [string, NativeValue] => [camel(name), said(shareOf(share))]));
  }
  if (!told.length) return undefined;
  if (!told.some(([, value]) => isCode(value))) return Object.fromEntries(told) as Plain;
  return codeValue(t.objectExpression(told.map(([name, value]) => t.objectProperty(t.identifier(name), isCode(value) ? value.code : typeof value === 'string' ? t.stringLiteral(value) : value as number < 0 ? t.unaryExpression('-', t.numericLiteral(-(value as number))) : t.numericLiteral(value as number)))));
}

/** The loss of every size that a box around the element would have made up for. */
export const loseSpare = (r: Reading): undefined => {
  for (const axis of ['x', 'y'] as const) for (const [name, made] of sizesOf(r, axis)) if (made instanceof Mixed) loseMixed(r, name);
  return undefined;
};
