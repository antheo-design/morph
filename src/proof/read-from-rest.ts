import * as t from '@babel/types';
import { propLocal } from '../form/names.js';
import { copy } from '../form/rename.js';
import { inScope } from '../form/scope.js';
import type { FormComponent, FormNode, FormProp, FormUnit } from '../form/types.js';
import { type CodeVisitor, walkNode, walkStep } from '../form/walk.js';
import { attributeName, domEvent, isEventProp } from '../readers/react/attributes.js';
import { bare } from './forms.js';

/**
 * `({ label, ...rest })` with `rest.type` in its code is `({ label, type, ...rest })` with `type` there, and with `type`
 * given on wherever the rest is. A framework that hands undeclared props on in another way than the declared ones has to
 * write the second, and so may someone who writes React. Where one of two files takes such a prop by its name and the
 * other reads it from its rest, the other is read as if it took it by name too.
 *
 * Not where an attribute of that name stands before the spread: `type="text" {...rest}` keeps its own while a parent
 * gives none, and a prop written by its name would clear it.
 */
export function withNamedReads(units: readonly FormUnit[], others: readonly FormUnit[], pairs: readonly (readonly [string, string])[]): readonly FormUnit[] {
  const known = new Map(others.flatMap((u) => u.components.map((c) => [placeOf(u, c), c] as const)));
  const beside = new Map(pairs);
  return units.map((u) => ({ ...u, components: u.components.map((c) => named(c, known.get(beside.get(placeOf(u, c)) ?? ''))) }));
}

/** A component by its file and name, which stay what they are while the two sides are read another way. */
export const placeOf = (unit: FormUnit, c: FormComponent): string => `${unit.file}\n${c.name}`;

function named(c: FormComponent, other: FormComponent | undefined): FormComponent {
  const { rest } = c;
  if (!rest || !other) return c;
  const read = new Map<string, t.Node>();
  walk(c, {
    enter(n, { scope }) {
      const key = memberOf(n, rest);
      if (key !== null && !inScope(scope, rest) && !read.has(key)) read.set(key, n);
    },
  });
  const before = setBefore(c.view, rest);
  const found = other.props.filter((q) => read.has(q.name) && !c.props.some((p) => p.name === q.name) && !c.names.has(propLocal(q.name)) && !before(q.name));
  if (!found.length) return c;
  const keys = new Set(found.map((q) => q.name));
  const out: FormComponent = {
    ...c,
    props: [...c.props, ...found.map((q): FormProp => ({ name: q.name, type: null, optional: true, fallback: null, markup: false, at: c.at }))],
    names: new Map([...c.names, ...found.map((q) => [propLocal(q.name), 'prop'] as const)]),
    steps: copy(c.steps),
    view: copy(c.view),
  };
  walk(out, {
    enter(n, place) {
      const key = memberOf(n, rest);
      if (key !== null && keys.has(key) && !inScope(place.scope, rest)) place.replace(Object.assign(t.identifier(propLocal(key)), { loc: n.loc }));
    },
    name(n, place) {
      if (n.name !== rest || place.role !== 'read' || inScope(place.scope, rest) || memberOf(place.parent, rest) !== null) return;
      if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
      place.replace(t.objectExpression([t.spreadElement(t.identifier(rest)), ...found.map((q) => t.objectProperty(t.stringLiteral(q.name), t.identifier(propLocal(q.name))))]));
    },
  });
  return out;
}

/** The whole component, from inside: a name of its own that something further in declares again is in scope there. */
function walk(c: FormComponent, visitor: CodeVisitor): void {
  for (const s of c.steps) walkStep(s, visitor);
  walkNode(c.view, visitor);
}

/** The name in `rest.name` and `rest['name']`, or null. */
function memberOf(n: t.Node | null, rest: string): string | null {
  if (!t.isMemberExpression(n) && !t.isOptionalMemberExpression(n)) return null;
  if (!t.isIdentifier(bare(n.object), { name: rest })) return null;
  if (n.computed) return t.isStringLiteral(n.property) ? n.property.value : null;
  return t.isIdentifier(n.property) ? n.property.name : null;
}

/** Whether something is given under a prop's name before the rest is spread, on any element. */
function setBefore(view: FormNode, rest: string): (name: string) => boolean {
  const attributes = new Set<string>();
  const events = new Set<string>();
  walkNode(view, {
    node(n) {
      if (n.kind !== 'element' && n.kind !== 'component') return;
      const given = n.kind === 'element' ? n.attrs : n.props;
      const at = given.findIndex((a) => a.name === '...' && a.value !== true && t.isIdentifier(bare(a.value), { name: rest }));
      if (at < 0) return;
      for (const a of given.slice(0, at)) attributes.add(a.name);
      if (n.kind === 'element') for (const e of n.events) if ((e.after ?? 0) <= at) events.add(e.name);
    },
  });
  return (name) => attributes.has('...') || attributes.has(name) || attributes.has(attributeName(name, 'div')) || (isEventProp(name) && events.has(domEvent(name, 'div', undefined).name));
}

/** Whether every element the rest is spread on has a handler of its own for that event after it (`<button {...rest} onClick={own}>`), so that no one hears what a parent gives. */
export function isReplaced(view: FormNode, rest: string, name: string): boolean {
  if (!isEventProp(name)) return false;
  let [spreads, replaced] = [0, 0];
  walkNode(view, {
    node(n) {
      const given = n.kind === 'element' ? n.attrs : n.kind === 'component' ? n.props : [];
      const at = given.findIndex((a) => a.name === '...' && a.value !== true && t.isIdentifier(bare(a.value), { name: rest }));
      if (at < 0) return;
      spreads++;
      if (n.kind === 'element' && n.events.some((e) => !e.capture && (e.after ?? 0) > at && e.name === domEvent(name, n.tag, undefined).name)) replaced++;
    },
  });
  return spreads > 0 && spreads === replaced;
}
