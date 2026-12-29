import * as t from '@babel/types';
import { freshName } from '../rename.js';
import { declaringScope, inScope, namesOf, NO_SCOPE, type Scope } from '../scope.js';
import type { FormUnit } from '../types.js';
import { walkUnit, type CodeVisitor } from '../walk.js';

/**
 * Gives a name declared further in another one where the component or hook has that name for itself. In the form a name
 * of the component means one thing everywhere in it, so a reader of the form never has to ask which of two is meant.
 *
 * `walk`: goes over the whole component or hook, with nothing around it.
 */
export function withNamesApart(names: ReadonlyMap<string, unknown>, walk: (visitor: CodeVisitor) => void): void {
  const hides = (name: string, scope: Scope): boolean => names.has(name) && (declaringScope(scope, name)?.parent ?? NO_SCOPE) !== NO_SCOPE;
  const used = new Set(names.keys());
  walk({ name: (n) => void used.add(n.name), label: (name) => void used.add(name) });
  const others = new Map<string, string>();
  const other = (name: string): string => {
    if (!others.has(name)) {
      others.set(name, freshName(name, used));
      used.add(others.get(name)!);
    }
    return others.get(name)!;
  };
  // the scopes are worked out on the names as they are, so nothing is changed before the walk is over
  const changes: (() => void)[] = [];
  const shorthands: t.ObjectProperty[] = [];
  walk({
    enter: (n) => void (t.isObjectProperty(n) && n.shorthand && shorthands.push(n)),
    name: (n, place) => void (hides(n.name, place.scope) && changes.push(() => (n.name = other(n.name)))),
    label: (name, scope, set) => void (hides(name, scope) && changes.push(() => set(other(name)))),
  });
  changes.forEach((change) => change());
  for (const p of shorthands) p.shorthand = t.isIdentifier(p.key) && namesOf(p.value)[0] === p.key.name;
}

/**
 * `Label.vue` that draws the `Label` of a package: a component has no name of its own in such a file, and in the form it
 * has one, so the import gives way (`import { Label as LabelPrimitive }`). A component that drew itself instead would never
 * end.
 */
export function withPartsApart(unit: FormUnit): void {
  const own = new Set(unit.components.map((c) => c.name));
  const clashing = unit.imports.filter((i) => own.has(i.local));
  if (!clashing.length) return;
  const used = new Set([...unit.imports.map((i) => i.local), ...own]);
  walkUnit(unit, { name: (n) => void used.add(n.name), label: (name) => void used.add(name) });
  const others = new Map<string, string>();
  for (const i of clashing) {
    const other = freshName(`${i.local}Primitive`, used);
    used.add(other);
    others.set(i.local, other);
    i.local = other;
  }
  const changes: (() => void)[] = [];
  walkUnit(unit, {
    enter: (n) => void (t.isObjectProperty(n) && n.shorthand && t.isIdentifier(n.value) && others.has(n.value.name) && (n.shorthand = false)),
    name: (n, place) => {
      const other = place.role === 'declare' || inScope(place.scope, n.name) ? undefined : others.get(n.name);
      if (other) changes.push(() => (n.name = other));
    },
    node: (n) => {
      const [head, ...more] = n.kind === 'component' ? n.name.split('.') : [];
      const other = others.get(head ?? '');
      if (n.kind === 'component' && other) changes.push(() => (n.name = [other, ...more].join('.')));
    },
  });
  // types stand beside the code, and the walk does not go into them
  const seen = new Set<object>();
  const types = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if ('type' in value && (t.isTSTypeQuery(value as t.Node) || t.isTSTypeReference(value as t.Node))) {
      const node = value as t.TSTypeQuery | t.TSTypeReference;
      let head: t.Node = t.isTSTypeQuery(node) ? node.exprName : node.typeName;
      while (t.isTSQualifiedName(head)) head = head.left;
      const name = t.isIdentifier(head) ? head : null;
      const other = name && others.get(name.name);
      if (name && other) changes.push(() => (name.name = other));
    }
    for (const [key, inner] of value instanceof Map ? value : Object.entries(value)) if (key !== 'loc' && key !== 'names') types(inner);
  };
  types([unit.types, unit.module, unit.contexts, unit.components, unit.hooks]);
  changes.forEach((change) => change());
}
