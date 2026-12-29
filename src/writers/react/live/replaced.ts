import * as t from '@babel/types';
import { asLatest, asWrite } from '../../../form/names.js';
import { unwrap } from '../../../form/scope.js';
import type { FormStep } from '../../../form/types.js';
import { walkCode, walkComponent, walkHook } from '../../../form/walk.js';
import type { Facts } from './facts.js';
import type { Hooks } from './hooks.js';

/** What an effect that reads a member of something has to be told to follow. */
export interface Members {
  path: readonly string[];
  /** set when no list says exactly what the source follows: whether React runs the effect for more than the source, or for less */
  off?: 'more' | 'less';
}

/**
 * An effect that reads `user.name` follows the object as well as the name in it: the source runs it again when another object
 * takes the place of the first, also one with the same name, and not when `user.age` is set in the same object. In a form
 * both are a write of `user`. A reader writes the second as a copy of the latest value with one thing changed
 * (`{ ...$latest(user), age: 2 }`), so the two can be told apart, and the list goes as deep as nothing on the way is replaced.
 */
export function membersFollowed(name: string, path: readonly string[], facts: Facts, hooks: Hooks): Members {
  if (!path.length) return { path };
  const kind = facts.kind(name);
  if (kind === 'cell') return inCell(name, path, facts);
  // a parent gives another object when it changes one
  if (kind === 'prop') return { path: [] };
  if (kind === 'derived') {
    // worked out again it is another object, unless what it comes from was only changed inside
    const inside = facts.sources(name).some((n) => facts.kind(n) === 'cell' && placesIn(facts).get(n)?.some((p) => p.length > 0));
    return inside ? { path, off: 'less' } : { path: [] };
  }
  if (kind !== 'hook' && kind !== 'context') return { path };
  const s = facts.of.steps.find((x): x is Extract<FormStep, { kind: 'hook' }> => x.kind === 'hook' && x.names.includes(name));
  const given = s && hooks.givenAs(s, name, path);
  if (given) {
    const inner = given.member.length ? membersFollowed(given.name, given.member, given.facts, hooks) : { path: [] };
    return { ...inner, path: [...path.slice(0, path.length - given.member.length), ...inner.path] };
  }
  // the object a hook or a context gives stays; what is in it nobody here can tell
  const whole = !s || t.isIdentifier(s.pattern);
  return path.length === 1 && whole ? { path } : { path, off: 'less' };
}

function inCell(name: string, path: readonly string[], facts: Facts): Members {
  const places = placesIn(facts).get(name) ?? [];
  const above = places.filter((p) => p.length < path.length && p.every((x, i) => x === path[i])).sort((a, b) => a.length - b.length)[0];
  if (!above) return { path };
  // another object there, or a change of something else in the same one: React sees another object each time
  const beside = places.some((p) => p.length > above.length && above.every((x, i) => x === p[i]) && !p.every((x, i) => i >= path.length || x === path[i]));
  return beside ? { path: above, off: 'more' } : { path: above };
}

const known = new WeakMap<Facts, Map<string, (readonly string[])[]>>();

/** Where in each cell the code puts something new: `[]` for another value altogether, `['age']` for a member. `*` is one worked out. */
function placesIn(facts: Facts): Map<string, (readonly string[])[]> {
  const before = known.get(facts);
  if (before) return before;
  const all = new Map<string, (readonly string[])[]>();
  known.set(facts, all);
  const visitor = {
    enter(n: t.Node): void {
      const write = asWrite(n);
      if (write) all.set(write.cell, [...(all.get(write.cell) ?? []), ...places(write.value, write.cell, [])]);
    },
  };
  if ('view' in facts.of) walkComponent(facts.of, visitor);
  else walkHook(facts.of, visitor);
  return all;
}

function places(value: t.Expression, cell: string, at: readonly string[]): (readonly string[])[] {
  const v = unwrap(value);
  const first = t.isObjectExpression(v) ? v.properties[0] : null;
  if (t.isObjectExpression(v) && t.isSpreadElement(first) && isPlace(first.argument, cell, at)) {
    return v.properties.slice(1).flatMap((p) => {
      if (t.isSpreadElement(p)) {
        const more = unwrap(p.argument);
        return t.isObjectExpression(more) ? more.properties.map((x) => [...at, keyOf(x)]) : [[...at, '*']];
      }
      const key = keyOf(p);
      return t.isObjectProperty(p) && t.isExpression(p.value) && key !== '*' ? places(p.value, cell, [...at, key]) : [[...at, key]];
    });
  }
  // a list or an object with something put in or taken out: made from what is there now, the way a reader writes a change inside
  return [madeFrom(v, cell) ? [...at, '*'] : at];
}

/** Whether a value is what the cell holds, changed: it goes through the latest value or spreads it. */
function madeFrom(value: t.Expression, cell: string): boolean {
  if (!t.isArrayExpression(value) && !t.isCallExpression(value) && !t.isObjectExpression(value)) return false;
  let found = false;
  walkCode(value, { enter: (n) => void (asLatest(n) === cell && (found = true)) });
  return found;
}

function isPlace(value: t.Expression, cell: string, at: readonly string[]): boolean {
  let n = unwrap(value);
  for (const key of [...at].reverse()) {
    if ((!t.isMemberExpression(n) && !t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.property, { name: key })) return false;
    n = unwrap(n.object);
  }
  return asLatest(n) === cell;
}

function keyOf(p: t.ObjectExpression['properties'][number]): string {
  if (t.isSpreadElement(p) || p.computed) return '*';
  return t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '*';
}
