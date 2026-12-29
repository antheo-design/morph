import * as t from '@babel/types';
import { writeCell } from '../../form/names.js';
import { copy, freshName } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormStep } from '../../form/types.js';
import type { Gives } from './gives.js';
import { isSetAt, memberSetter, type Meaning } from '../../form/live/meaning.js';
import { capitalize } from './names.js';
import type { Site } from './site.js';
import { id, keyOf, property, standsAt } from '../../form/live/tree.js';

/**
 * In Vue a ref is handed around, and whoever has it can write it. The form hands on the value, which others can only
 * read, so where one of them writes it, the owner hands on a function that sets it too: `{ open, setOpen }`.
 */

/** The refs in a value that someone writes, by their names in it, and `''` for a value that is a ref itself. With each, the name its setter must have; null where the giver may choose. */
export type Wanted = ReadonlyMap<string, string | null>;

const SCRIPT = { world: 'script' } as const;

/** The value with a function beside each wanted ref in it. `missing`: those that cannot be set from here. */
export function withSetters(node: t.Expression, value: t.Expression, gives: Gives, wanted: Wanted, s: Site): { value: t.Expression; gives: Gives; missing: string[] } {
  const n = unwrap(node);
  const missing: string[] = [];
  if (gives.is === 'object') {
    const members = new Map(gives.members);
    for (const [key, name] of wanted) {
      const ref = members.get(key);
      if (ref?.is !== 'ref' || (ref.set !== undefined && (name ?? ref.set) === ref.set)) continue;
      const set = ref.element ? null : setterOf(givenUnder(n, key, s), node, s);
      const called = name ?? freshName(`set${capitalize(key)}`, new Set(members.keys()));
      // an object kept elsewhere has it already, when it is the one that was asked
      const has = t.isMemberExpression(set) && t.isIdentifier(value) && t.isIdentifier(set.object, { name: value.name }) && t.isIdentifier(set.property, { name: called });
      if (!set || (!has && (!t.isObjectExpression(value) || members.has(called)))) {
        missing.push(key);
        continue;
      }
      if (!has) (value as t.ObjectExpression).properties.push(property(called, set));
      members.set(key, { ...ref, set: called });
      members.set(called, SETS);
    }
    return { value, gives: { is: 'object', members }, missing };
  }
  if (gives.is === 'list' && t.isArrayExpression(value) && t.isArrayExpression(n)) {
    const items = [...gives.items];
    for (const key of wanted.keys()) {
      const ref = items[Number(key)];
      if (ref?.is !== 'ref') continue;
      const set = ref.element ? null : setterOf(s.code.meaning(n.elements[Number(key)]!, SCRIPT), node, s);
      if (!set) {
        missing.push(key);
        continue;
      }
      items[Number(key)] = { ...ref, set: String(items.length) };
      items.push(SETS);
      value.elements.push(set);
    }
    return { value, gives: { is: 'list', items }, missing };
  }
  return { value, gives, missing: [...wanted.keys()].filter((key) => key !== '') };
}

/** A composable whose result is a ref that its callers write gives a pair: `[open, setOpen]`. */
export function asPair(node: t.Expression, value: t.Expression, gives: Gives, s: Site): { value: t.Expression; gives: Gives } {
  const set = gives.is === 'ref' && !gives.element ? setterOf(s.code.meaning(unwrap(node), SCRIPT), node, s) : null;
  return set && gives.is === 'ref' ? { value: standsAt(t.arrayExpression([value, set]), node), gives: { ...gives, set: '1' } } : { value, gives };
}

const SETS: Gives = { is: 'value', shape: { is: 'function', gives: () => ({ is: 'nothing' }) } };

/** What an object has under a key, also through `...toRefs(state)` and when the object is known by a name. */
function givenUnder(node: t.Node, key: string, s: Site): Meaning | null {
  const whole = s.code.meaning(node, SCRIPT);
  if (whole?.is === 'object') return whole.members.get(key) ?? null;
  if (!t.isObjectExpression(node)) return null;
  for (const p of [...node.properties].reverse()) {
    if (t.isObjectProperty(p) && keyOf(p) === key) return s.code.meaning(p.value, SCRIPT);
    if (!t.isSpreadElement(p)) continue;
    const from = unwrap(p.argument);
    const state = t.isCallExpression(from) && s.vue(from.callee) === 'toRefs' ? from.arguments[0] : from;
    const m = state ? s.code.meaning(state, SCRIPT) : null;
    if (m?.is === 'object' && m.members.has(key)) return m.members.get(key)!;
  }
  return null;
}

/** The function that gives a ref another value: one that is there already, or a new one for a cell. Null for what nobody can write from here. */
export function setterOf(m: Meaning | null, at: t.Node, s: Site): t.Expression | null {
  if (m?.is !== 'ref' && m?.is !== 'place') return null;
  const { cell, path = [] } = m;
  const { write } = cell;
  if (isSetAt(cell, path)) return write.by === 'member' ? memberSetter(cell.name, write) : write.by === 'giver' ? write.setter() : null;
  if (path.length || cell.kind === 'element' || cell.kind === 'box') return null;
  if (write.by === 'call') return id(write.name);
  if (write.by !== 'cell') return null;
  const known = s.table.setters.get(cell.name);
  if (known) return id(known);
  const name = s.table.claim(`set${capitalize(cell.name)}`, 'function');
  s.table.setters.set(cell.name, name);
  const given = freshName('next', s.table.taken);
  const next = id(given, at);
  const type = typeOfCell(cell.name, s);
  if (type) next.typeAnnotation = t.tsTypeAnnotation(type);
  s.steps.push({ kind: 'function', name, node: standsAt(t.arrowFunctionExpression([next], t.blockStatement([t.expressionStatement(writeCell(cell.name, id(given)))])), at), at: s.report.at(at) });
  return id(name);
}

/** The type of what a cell holds, in a file that has types: the one written there, or that of its plain first value. */
function typeOfCell(name: string, s: Site): t.TSType | null {
  if (!s.typescript) return null;
  const step = s.steps.find((x): x is Extract<FormStep, { kind: 'cell' }> => x.kind === 'cell' && x.name === name);
  if (step?.type) return copy(step.type);
  const shape = s.table.shapes.get(name) ?? { is: 'unknown' };
  if (shape.is === 'string') return t.tsStringKeyword();
  if (shape.is === 'number') return t.tsNumberKeyword();
  return shape.is === 'boolean' ? t.tsBooleanKeyword() : null;
}
