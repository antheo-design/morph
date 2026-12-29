import * as t from '@babel/types';
import { unwrap } from '../scope.js';
import { copy } from '../rename.js';
import type { Key } from './meaning.js';
import { parts, present, type Shape, type Shapes } from './shapes.js';
import { keyOf, member, property } from './tree.js';

/**
 * A change made inside a value a cell holds. Vue notices these; the form, like React, only knows a new value for the
 * whole cell. So `user.value.name = 'Ada'` becomes a write of `{ ...user, name: 'Ada' }`, and `list.value.push(x)` one
 * of `[...list, x]`: the view shows the same, as long as nothing else holds on to the old object. The code around a
 * change is checked for that (aliases.ts).
 */
export type Change =
  | { does: 'set'; value: (now: t.Expression) => t.Expression }
  | { does: 'delete' }
  | { does: 'call'; method: string; args: t.CallExpression['arguments'] };

/** What the change needs to know of a value: its kind. */
type Kinds = Pick<Shapes, 'of'>;

/** The methods that change the list they are called on. */
export const LIST_CHANGES: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);

/** The methods that change a date. No framework notices them: a date in a state is the plain one it was given. */
export const DATE_CHANGES = /^set(?:UTC)?(?:Date|Month|FullYear|Hours|Minutes|Seconds|Milliseconds|Time|Year)$/;

export function changeInside(base: t.Expression, path: Key[], change: Change, shapes: Kinds): { value: t.Expression } | { why: string } {
  if (change.does === 'delete' && path.length === 1) return without(base, path[0]!, shapes);
  const [key, ...rest] = path;
  if (key === undefined) {
    if (change.does === 'set') return { value: change.value(copy(base)) };
    return change.does === 'call' ? afterCall(base, change.method, change.args, shapes) : { why: 'This deletes a whole value, which has no meaning.' };
  }
  const inner = changeInside(valueAt(base, key), rest, change, shapes);
  if ('why' in inner) return inner;
  const kind = kindOf(shapes.of(base));
  const entry = typeof key === 'string' ? property(key, inner.value) : t.objectProperty(copy(key), inner.value, true);
  if (kind === 'list') {
    // Object.assign sets one place of the copied list, also one just past its end, as a plain write does
    const index = typeof key === 'string' && /^\d+$/.test(key) ? t.objectProperty(t.numericLiteral(Number(key)), inner.value) : entry;
    return { value: t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('assign')), [spreadList(base), t.objectExpression([index])]) };
  }
  if (kind === 'object' || (kind === 'unknown' && typeof key === 'string' && !/^\d+$/.test(key))) {
    // a second change of a copy made here is one more member of it
    const before = t.isObjectExpression(base) && typeof key === 'string' ? base.properties : [t.spreadElement(copy(base))];
    return { value: t.objectExpression([...before, entry]) };
  }
  return { why: `One place of a value is changed here, and it cannot be told whether the value is ${kind === 'unknown' ? 'a list or an object' : 'one that can be copied'}; give the ref a type.` };
}

/** What a value is, also when it is one of several of the same kind. */
function kindOf(shape: Shape): Shape['is'] {
  const [first, ...others] = parts(present(shape));
  return first && others.every((o) => o.is === first.is) ? first.is : 'choice';
}

/** `base[key]`; of a copy made by an earlier change, what that change gave it or what it was copied from. */
function valueAt(base: t.Expression, key: Key): t.Expression {
  if (t.isObjectExpression(base) && typeof key === 'string') {
    const [from, ...given] = base.properties;
    const last = given.findLast((p) => t.isObjectProperty(p) && keyOf(p) === key);
    if (t.isObjectProperty(last)) return copy(last.value as t.Expression);
    if (t.isSpreadElement(from) && given.every((p) => t.isObjectProperty(p) && keyOf(p) !== null)) return member(copy(from.argument), key);
  }
  return member(copy(base), copy(key));
}

function spreadList(list: t.Expression): t.ArrayExpression {
  return t.arrayExpression([t.spreadElement(copy(list))]);
}

/** The object without one of its members. */
function without(base: t.Expression, key: Key, shapes: Kinds): { value: t.Expression } | { why: string } {
  if (kindOf(shapes.of(base)) === 'list') return { why: 'delete leaves a hole in a list, which the form has no write for; use splice.' };
  const name = typeof key === 'string' ? t.stringLiteral(key) : t.callExpression(t.identifier('String'), [copy(key)]);
  const entries = t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('entries')), [copy(base)]);
  const other = t.arrowFunctionExpression([t.arrayPattern([t.identifier('name')])], t.binaryExpression('!==', t.identifier('name'), name));
  return { value: t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('fromEntries')), [t.callExpression(t.memberExpression(entries, t.identifier('filter')), [other])]) };
}

/** The value a list, set or map has after one of the methods that change it in place. */
function afterCall(base: t.Expression, method: string, args: t.CallExpression['arguments'], shapes: Kinds): { value: t.Expression } | { why: string } {
  const now = (): t.Expression => copy(base);
  const all = (): t.SpreadElement => t.spreadElement(now());
  const items = args.map((a) => a as t.Expression | t.SpreadElement);
  const call = (name: string): { value: t.Expression } => ({ value: t.callExpression(t.memberExpression(now(), t.identifier(name)), args) });
  const made = (name: 'Set' | 'Map', content: t.Expression[]): { value: t.Expression } => ({ value: t.newExpression(t.identifier(name), content) });
  const kind = kindOf(shapes.of(base));
  if (kind === 'set' || kind === 'map') {
    const Kind = kind === 'set' ? 'Set' : 'Map';
    if (method === 'clear') return made(Kind, []);
    if (method === 'add') return made('Set', [t.arrayExpression([all(), ...items])]);
    if (method === 'set') return made('Map', [t.arrayExpression([all(), t.arrayExpression(items)])]);
    if (method === 'delete' && t.isExpression(args[0]) && isPlain(args[0])) {
      const kept = t.arrowFunctionExpression([kind === 'set' ? t.identifier('kept') : t.arrayPattern([t.identifier('kept')])], t.binaryExpression('!==', t.identifier('kept'), args[0]));
      return made(Kind, [t.callExpression(t.memberExpression(t.arrayExpression([all()]), t.identifier('filter')), [kept])]);
    }
    return { why: `This calls ${method}() on a ${kind}, and what it takes cannot be told before it runs.` };
  }
  switch (method) {
    case 'push':
      return { value: t.arrayExpression([all(), ...items]) };
    case 'unshift':
      return { value: t.arrayExpression([...items, all()]) };
    case 'pop':
      return { value: t.callExpression(t.memberExpression(now(), t.identifier('slice')), [t.numericLiteral(0), t.unaryExpression('-', t.numericLiteral(1))]) };
    case 'shift':
      return { value: t.callExpression(t.memberExpression(now(), t.identifier('slice')), [t.numericLiteral(1)]) };
    case 'splice':
      return call('toSpliced');
    case 'sort':
      return call('toSorted');
    case 'reverse':
      return call('toReversed');
    case 'fill':
    case 'copyWithin':
      return { value: t.callExpression(t.memberExpression(spreadList(base), t.identifier(method)), args) };
    default:
      return { why: `${method}() changes this value in a way the form has no write for.` };
  }
}

/** A value that is the same each time the filter looks at it. */
function isPlain(node: t.Expression): boolean {
  const n = unwrap(node);
  return t.isIdentifier(n) || t.isLiteral(n) || (t.isMemberExpression(n) && isPlain(n.object) && (!n.computed || (t.isExpression(n.property) && isPlain(n.property))));
}
