import { TmplAstBoundAttribute, TmplAstElement } from '@angular/compiler';
import * as t from '@babel/types';
import { keyOf } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import { BINDING } from './nodes.js';
import { visitTemplate, type Template } from './parse.js';
import type { ClassFacts, InputFacts, Match } from './project.js';
import type { Uses } from './uses.js';

/** An input that is there only to be handed on, and what stands in its place when a parent gave nothing. */
export interface HandedOn {
  input: InputFacts;
  /** `size="default" {...rest}`: the value written before the rest props */
  under: t.Expression | null;
}

/**
 * The inputs of a component that hands its attributes on to another one:
 *
 *     <ui-input [type]="type()" [size]="size() ?? 'sm'" [restProps]="{ 'data-slot': 'group', ...restProps() }" />
 *
 * Angular has no spreading, so what the inner component has a name for is an input here too, bound to the input of the
 * same name and read nowhere else. In the form those are some of the props that are gathered and spread. Each has to
 * reach the inner component as the spread would bring it: an input with a default of its own there needs that default
 * in the binding, for Angular's is replaced by an undefined that is bound to it.
 */
export function handedRest(facts: ClassFacts, template: Template, uses: Uses, matches: (node: TmplAstElement) => Match[]): Map<TmplAstBoundAttribute, HandedOn> {
  const out = new Map<TmplAstBoundAttribute, HandedOn>();
  const { rest } = facts;
  if (!rest || uses.of(rest.member).length !== 1) return out;
  visitTemplate(template.nodes, (n) => {
    if (!(n instanceof TmplAstElement)) return;
    const child = matches(n).find((m) => m.is === 'class' && m.facts.kind === 'Component');
    if (child?.is !== 'class' || !child.facts.rest) return;
    const given = n.inputs.find((i) => i.name === child.facts.rest?.name && i.type === BINDING.property);
    const whole = given && template.code.expression(given.value);
    const names = new Set(child.facts.inputs.map((i) => i.react));
    if (!whole || !holdsRest(unwrap(whole), rest.member, names)) return;
    for (const a of n.inputs) {
      if (a === given || a.type !== BINDING.property) continue;
      const inner = child.facts.inputs.find((i) => i.name === a.name);
      const code = template.code.expression(a.value);
      const found = inner && code ? handed(unwrap(code), inner, facts, uses) : null;
      if (found) out.set(a, found);
    }
  });
  return out;
}

/** `restProps()`, or an object that spreads it beside attributes the inner component has no name for. */
function holdsRest(value: t.Expression, member: string, names: ReadonlySet<string>): boolean {
  if (!t.isObjectExpression(value)) return readOf(value) === member;
  return value.properties.every((p) => (t.isSpreadElement(p) ? readOf(unwrap(p.argument)) === member : t.isObjectProperty(p) && keyOf(p) !== null && !names.has(keyOf(p)!)));
}

function handed(value: t.Expression, inner: InputFacts, facts: ClassFacts, uses: Uses): HandedOn | null {
  const own = (member: string | null, times: number): InputFacts | null => {
    const input = member === null ? undefined : facts.inputs.find((i) => i.member === member);
    return input && input.react === inner.react && input.name === inner.name && !input.fallback && !input.transform && !input.model && input.optional && uses.of(input.member).length === times ? input : null;
  };
  // [type]="type()"
  const plain = own(readOf(value), 1);
  if (plain) return inner.fallback ? null : { input: plain, under: null };
  // [size]="size() ?? 'sm'"
  if (t.isLogicalExpression(value, { operator: '??' })) {
    const input = own(readOf(unwrap(value.left)), 1);
    // (null, which the type allows, would be given where React hands it on)
    return input && input.type && !allowsNull(input.type.type) ? { input, under: value.right } : null;
  }
  // [size]="size() === undefined ? 'sm' : size()"
  if (t.isConditionalExpression(value)) {
    const test = unwrap(value.test);
    if (!t.isBinaryExpression(test, { operator: '===' }) || !t.isExpression(test.left) || !t.isIdentifier(unwrap(test.right), { name: 'undefined' })) return null;
    const member = readOf(unwrap(test.left));
    const input = readOf(unwrap(value.alternate)) === member ? own(member, 2) : null;
    return input && { input, under: value.consequent };
  }
  return null;
}

/** Whether a type may hold null, or is one this file cannot see into. */
function allowsNull(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.some(allowsNull);
  return !(t.isTSStringKeyword(type) || t.isTSNumberKeyword(type) || t.isTSBooleanKeyword(type) || t.isTSUndefinedKeyword(type) || t.isTSLiteralType(type));
}

/** `size()` */
function readOf(value: t.Expression): string | null {
  const callee = t.isCallExpression(value) && !value.arguments.length ? unwrap(value.callee as t.Expression) : null;
  return t.isIdentifier(callee) ? callee.name : null;
}

/** Whether the value before the rest props is the default the inner component has anyway. */
export function isItsDefault(under: t.Expression, inner: InputFacts): boolean {
  return !!inner.fallback && t.isNodesEquivalent(unwrap(under), unwrap(inner.fallback));
}
