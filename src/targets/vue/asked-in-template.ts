import * as t from '@babel/types';
import type { ComponentIR, ScriptItem } from '../../ir/model.js';
import { substitute, substituteTemplate, templateExpressions } from '../shared/inline.js';
import { childrenTests } from '../shared/markup-tests.js';

/**
 * `const has = icon ? 'has' : 'not'` with markup given for `icon`: a computed value would ask the slots once and keep
 * the answer, since Vue does not follow them, and it would not know of markup a prop's slot brings. The template asks
 * again each time it is drawn, so a value only the template reads is written there, in place of its name.
 */
export function askInTemplate(comp: ComponentIR): void {
  const markup = comp.props.filter((p) => p.kind === 'children' || p.kind === 'node');
  if (!markup.length) return;
  for (const item of [...comp.items]) {
    if (item.kind !== 'derived' || !t.isIdentifier(item.id) || item.deps?.length || !asksOnly(item.init, comp, markup.map((p) => p.local))) continue;
    const { name } = item.id;
    const readers = comp.items.filter((other): other is Extract<ScriptItem, { kind: 'derived' }> => other !== item && reads(other, name, comp));
    if (readers.some((r) => r.kind !== 'derived') || !reads(comp.template, name, comp) && !readers.length) continue;
    // what reads it beside the script and the template (markup kept as code, a hook's own file) keeps the name
    if (Object.entries(comp).some(([key, value]) => !['items', 'template', 'refs', 'bindings'].includes(key) && reads(value, name, comp))) continue;
    const split = workAfterTheQuestion(item.init, comp, markup.map((p) => p.local), name);
    const map = new Map([[name, split?.asked ?? item.init]]);
    const [template, ...more] = substituteTemplate(comp.template, map, comp.refs, 'own');
    if (!template || more.length || !split && templateExpressions(template).some((e) => reads(e, name, comp))) continue;
    for (const r of readers) r.init = substitute(r.init, map, comp.refs);
    comp.template = template;
    if (split) {
      item.init = split.work;
      continue;
    }
    comp.items.splice(comp.items.indexOf(item), 1);
  }
}

/**
 * `children || !rows ? undefined : sorted(rows)` in two: what asks for the markup, written where the value is read
 * (`$slots.default ? undefined : list`), and the work, which stays a computed value of its own and is done once. A
 * computed value is worked out when it is read, so with the markup there it is not, as before.
 */
function workAfterTheQuestion(init: t.Expression, comp: ComponentIR, locals: string[], name: string): { asked: t.Expression; work: t.Expression } | null {
  if (!t.isConditionalExpression(init) || !works(init.alternate)) return null;
  const tests: t.Expression[] = [];
  const flat = (e: t.Expression): void => void (t.isLogicalExpression(e, { operator: '||' }) ? (flat(e.left), flat(e.right)) : tests.push(e));
  flat(init.test);
  const asks = (e: t.Node): boolean => locals.some((local) => reads(e, local, comp));
  const first = tests.findIndex((e) => !asks(e));
  const [asking, rest] = first < 0 ? [tests, []] : [tests.slice(0, first), tests.slice(first)];
  if (!asking.length || [...rest, init.consequent, init.alternate].some(asks)) return null;
  const either = (all: t.Expression[]): t.Expression => all.reduce((a, b) => t.logicalExpression('||', a, b));
  const read = t.identifier(name);
  comp.refs.set(read, name);
  const nothing = substitute(init.consequent, new Map(), comp.refs);
  return { asked: t.conditionalExpression(either(asking), nothing, read), work: rest.length ? t.conditionalExpression(either(rest), init.consequent, init.alternate) : init.alternate };
}

/** Whether an expression does more than read. */
function works(e: t.Expression): boolean {
  let any = false;
  t.traverseFast(e, (n) => void (any ||= t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n)));
  return any;
}

/** Whether an expression asks for markup, and reads it for nothing else. */
function asksOnly(e: t.Expression, comp: ComponentIR, locals: string[]): boolean {
  let any = false;
  const root = t.expressionStatement(e);
  for (const local of locals) {
    let all = 0;
    t.traverseFast(root, (n) => void (t.isIdentifier(n) && comp.refs.get(n) === local && all++));
    const asked = childrenTests(root, comp, local).length;
    if (asked < all) return false;
    any ||= asked > 0;
  }
  return any;
}

function reads(root: unknown, name: string, comp: ComponentIR): boolean {
  const seen = new Set<object>();
  const look = (value: unknown): boolean => {
    if (!value || typeof value !== 'object' || seen.has(value)) return false;
    seen.add(value);
    if (Array.isArray(value)) return value.some(look);
    if (t.isIdentifier(value as t.Node)) return comp.refs.get(value as t.Identifier) === name;
    return Object.entries(value).some(([key, v]) => key !== 'loc' && !/Comments$/.test(key) && look(v));
  };
  return look(root);
}
