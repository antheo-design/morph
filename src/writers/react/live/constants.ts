import * as t from '@babel/types';
import { asWrite, propLocal } from '../../../form/names.js';
import { freeNames } from '../../../form/rename.js';
import { unwrap } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormStep, FormUnit } from '../../../form/types.js';
import { walkCode, walkComponent, walkHook, type CodeVisitor } from '../../../form/walk.js';
import { isCheap } from './effects.js';
import { Facts } from './facts.js';
import { rootOf } from './held.js';
import { OnlyRead } from './only-read.js';
import { isPure } from './pure.js';
import type { Asked } from './remedy.js';

type Derived = Extract<FormStep, { kind: 'derived' }>;

/**
 * What setup code works out once. Elsewhere it runs once for each component, in React on every render, so a constant is written
 * the simplest way that keeps its one value: plainly where working it out again gives the same, above the component where it
 * holds only data that nothing changes or hands on, and as a state nobody sets where it is made, or where it is the first of a
 * value that changes. Above the component one object serves every instance, so one that is filled or given away stays inside.
 */
export function constants(of: FormComponent | FormHook, unit: FormUnit, asked: Asked): void {
  const facts = new Facts(of, asked.source);
  const alone = onlyMembers(of);
  const uses = new OnlyRead(of);
  const taken = new Set(unit.components.filter((c) => c !== of).flatMap((c) => [...c.names.keys()]).concat(unit.hooks.filter((h) => h !== of).flatMap((h) => [...h.names.keys()])));
  of.steps = of.steps.flatMap((s): FormStep[] => {
    if (s.kind !== 'derived' || s.deps !== 'mount') return [s];
    const plain: Derived = { ...s, memo: false };
    delete plain.deps;
    const changing = facts.readBy(s.value).some((n) => facts.changes(n));
    if (!changing && isCheap(s.value)) return [plain];
    if (!changing && isData(s.value) && uses.isOnlyRead(s.name, s.value) && !taken.has(s.name) && ![...freeNames(s.value)].some((n) => of.names.has(n))) {
      const target = t.identifier(s.name);
      if (s.type) target.typeAnnotation = t.tsTypeAnnotation(s.type);
      unit.module.push(t.variableDeclaration('const', [t.variableDeclarator(target, s.value)]));
      of.names.delete(s.name);
      return [];
    }
    // `actions.save()`: which object the function is in is nobody's business
    if (alone.has(s.name) && isBundle(s.value)) return [plain];
    of.names.set(s.name, 'cell');
    return [{ kind: 'cell', name: s.name, init: s.value, lazy: needsFunction(s.value, of), type: s.type, at: s.at }];
  });
  order(of, asked);
}

/**
 * Whether a state gets its first value from a function (`useState(() => …)`): where it takes work, and where it could be a
 * function itself, which React would call.
 */
export function needsFunction(value: t.Expression, of: FormComponent | FormHook): boolean {
  const v = unwrap(value);
  if (t.isLiteral(v)) return t.isTemplateLiteral(v);
  if (!t.isIdentifier(v) || !('view' in of)) return true;
  const prop = of.props.find((p) => propLocal(p.name) === v.name);
  return !prop || !(prop.type ? isDataType(prop.type) : prop.fallback && t.isLiteral(prop.fallback));
}

/** A type that says the value is no function. */
function isDataType(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.every(isDataType);
  return t.isTSStringKeyword(type) || t.isTSNumberKeyword(type) || t.isTSBooleanKeyword(type) || t.isTSNullKeyword(type) || t.isTSUndefinedKeyword(type) || t.isTSLiteralType(type) || t.isTSArrayType(type) || t.isTSTupleType(type);
}

/** A list or object of data: nothing is called, made or kept in it that belongs to one component. */
function isData(value: t.Expression): boolean {
  let data = isPure(value, () => false);
  t.traverseFast(value, (n) => void ((t.isFunction(n) || t.isCallExpression(n) || t.isNewExpression(n)) && (data = false)));
  return data;
}

/** An object of functions. */
function isBundle(value: t.Expression): boolean {
  const v = unwrap(value);
  return t.isObjectExpression(v) && v.properties.every((p) => t.isObjectMethod(p) || (t.isObjectProperty(p) && (t.isFunction(p.value) || t.isIdentifier(p.value))));
}

/** Names that are only read to take a member out of them, and are given none. */
function onlyMembers(of: FormComponent | FormHook): Set<string> {
  const all = new Set<string>();
  const whole = new Set<string>();
  const v: CodeVisitor = {
    enter(n) {
      // an object that is given something more has to be the same one the next time
      const changed = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) || t.isUnaryExpression(n, { operator: 'delete' }) ? n.argument : null;
      const root = changed && rootOf(changed);
      if (t.isIdentifier(root)) whole.add(root.name);
    },
    name(n, place) {
      all.add(n.name);
      const { parent } = place;
      if (!((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && !parent.computed)) whole.add(n.name);
    },
  };
  if ('view' in of) walkComponent(of, v);
  else walkHook(of, v);
  return new Set([...all].filter((n) => !whole.has(n)));
}

/** A first value that reads what setup code has written before it: React would work it out before that code runs. */
function order(of: FormComponent | FormHook, asked: Asked): void {
  const written = new Set<string>();
  const sync = (code: t.Node, on: (n: t.Node) => void): void => void walkCode(code, { enter: (n) => (t.isFunction(n) ? false : on(n)) });
  for (const s of of.steps) {
    if (s.kind === 'effect' && s.when === 'before-update' && s.deps === 'mount') sync(s.body, (n) => void (asWrite(n) && written.add(asWrite(n)!.cell)));
    if ((s.kind !== 'cell' && s.kind !== 'box') || !s.init || !written.size) continue;
    sync(s.init, (n) => {
      if (t.isIdentifier(n) && written.has(n.name)) asked.refuse('react-setup-order', `${s.name} starts with ${n.name}, which setup code has changed before. React works out every first value before it runs that code.`, s.at);
    });
  }
}
