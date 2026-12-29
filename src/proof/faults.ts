import * as t from '@babel/types';
import { CALLS } from '../form/calls.js';
import { propLocal } from '../form/names.js';
import type { At, FormAttr, FormComponent, FormEvent, FormHook, FormNode, FormProp, FormStep, FormUnit } from '../form/types.js';
import { type Change, changed } from './change.js';
import { bare, childrenOf, codeOf, isLatestCall, isWriteCall } from './forms.js';
import { usedNames } from './names.js';

/**
 * Plants faults in a form, one at a time. Each result is the form with a single small change a converter could make by
 * mistake: a write left out, a condition turned around, a dependency forgotten. The proof is tested with them: it must
 * not call any of them the same as the original (tests/proof/faults.test.ts).
 *
 * A kind only applies where its change can be noticed. `setTimeout(f, 0)` without the 0 is no fault, and neither is a
 * default nobody uses. What a kind cannot see from the form (two writes of which the second always wins) is for the test
 * that uses the fault to say.
 */
export interface Fault {
  kind: FaultKind;
  /** what was changed, for a reader */
  what: string;
  at: At | null;
  unit: FormUnit;
}

type Area = 'state' | 'handlers' | 'effects' | 'view' | 'props';
type Owner = FormComponent | FormHook;
type AttrHolder = Extract<FormNode, { kind: 'element' | 'component' }>;

/** Something in a form a fault can be planted at. */
type Site =
  | { on: 'step'; step: FormStep; of: Owner }
  | { on: 'prop'; prop: FormProp; of: Owner }
  | { on: 'node'; node: FormNode; of: Owner; siblings: readonly FormNode[] }
  | { on: 'attr'; attr: FormAttr; node: FormNode; of: Owner }
  | { on: 'event'; event: FormEvent; node: AttrHolder; of: Owner }
  | { on: 'code'; node: t.Node; parent: t.Node | null; of: Owner | null };

interface Kind {
  about: Area;
  /** what the change does, as the end of "the output …" */
  does: string;
  /** the changes it makes at a site, each with a few words for what was there */
  at(site: Site): Planted[];
}
type Planted = Change & { was: string };

/** What a reader puts around a value to say how it is meant: without the value there is nothing it could say. */
const MARKS = new Set<string>(Object.values(CALLS).filter((c) => c !== CALLS.afterView));

const take = (target: object, was: string): Planted => ({ target, put: [], was });
const put = (target: object, by: object, was: string): Planted => ({ target, put: [by], was });
const nothing = (): t.Identifier => t.identifier('undefined');

/** Another value than this one, whatever the state is. */
function other(raw: t.Expression): t.Expression {
  const v = bare(raw);
  if (t.isBooleanLiteral(v)) return t.booleanLiteral(!v.value);
  if (t.isNumericLiteral(v)) return t.numericLiteral(v.value + 1);
  if (t.isStringLiteral(v)) return t.stringLiteral(`${v.value}x`);
  if (t.isUnaryExpression(v, { operator: '!' })) return v.argument;
  if (t.isNullLiteral(v) || t.isIdentifier(v, { name: 'undefined' })) return t.stringLiteral('x');
  if (t.isArrayExpression(v)) return t.arrayExpression([...v.elements, nothing()]);
  return t.arrayExpression([raw]);
}

const COMPARED: Record<string, t.BinaryExpression['operator']> = { '<': '<=', '<=': '<', '>': '>=', '>=': '>', '===': '!==', '!==': '===', '==': '!=', '!=': '==' };

const text = (node: t.Node): string => {
  const n = bare(node);
  if (t.isIdentifier(n)) return n.name;
  if (t.isStringLiteral(n)) return `'${n.value}'`;
  if (t.isNumericLiteral(n) || t.isBooleanLiteral(n)) return String(n.value);
  if (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) return `${text(n.object)}.${n.computed ? '[…]' : text(n.property)}`;
  if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) return `${text(n.callee)}(${n.arguments.map((a) => text(a)).join(', ')})`;
  if (t.isBinaryExpression(n) || t.isLogicalExpression(n)) return `${text(n.left)} ${n.operator} ${text(n.right)}`;
  if (t.isUnaryExpression(n)) return `${n.operator}${text(n.argument)}`;
  return '…';
};

/** A kind for code: `find` gives the changes at one node of it. */
const inCode = (about: Area, does: string, find: (node: t.Node, site: Extract<Site, { on: 'code' }>) => Planted[]): Kind => ({ about, does, at: (s) => (s.on === 'code' ? find(s.node, s) : []) });
const onNode = (does: string, find: (node: FormNode, site: Extract<Site, { on: 'node' }>) => Planted[]): Kind => ({ about: 'view', does, at: (s) => (s.on === 'node' ? find(s.node, s) : []) });
const onAttr = (does: string, find: (attr: FormAttr, node: FormNode) => Planted[]): Kind => ({ about: 'view', does, at: (s) => (s.on === 'attr' ? find(s.attr, s.node) : []) });
const onEvent = (does: string, find: (event: FormEvent, node: AttrHolder) => Planted[]): Kind => ({ about: 'view', does, at: (s) => (s.on === 'event' ? find(s.event, s.node) : []) });
const onStep = (about: Area, does: string, find: (step: FormStep, of: Owner) => Planted[]): Kind => ({ about, does, at: (s) => (s.on === 'step' ? find(s.step, s.of) : []) });
const onProp = (does: string, find: (prop: FormProp, of: Owner) => Planted[]): Kind => ({ about: 'props', does, at: (s) => (s.on === 'prop' ? find(s.prop, s.of) : []) });

const isCall = (n: t.Node): n is t.CallExpression | t.OptionalCallExpression => t.isCallExpression(n) || t.isOptionalCallExpression(n);
/** Whether a call stands where only what it does counts: as a statement, or as all a handler does. */
const forItsEffect = (n: t.Node, parent: t.Node | null): boolean => t.isExpressionStatement(parent) || (t.isArrowFunctionExpression(parent) && parent.body === n);
const acts = (s: t.Statement): boolean => t.isExpressionStatement(s) && (isCall(bare(s.expression)) || t.isAssignmentExpression(bare(s.expression)));
const isOptional = (name: string, of: Owner | null): boolean => !!of && 'props' in of && of.props.some((p) => propLocal(p.name) === name && p.optional && !p.fallback);
const statements = (n: t.Node): readonly t.Statement[] => (t.isBlockStatement(n) ? n.body : t.isSwitchCase(n) ? n.consequent : []);
const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);

/** A cell or box a value reads, also through values worked out from it. */
function readsOf(code: t.Node, of: Owner | null, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  const visit = (n: t.Node): void => {
    if (isWriteCall(n)) return n.arguments.slice(1).forEach(visit);
    if (t.isIdentifier(n) && !seen.has(n.name)) {
      const step = of?.steps.find((s) => 'name' in s && s.name === n.name);
      if (step?.kind === 'cell' || step?.kind === 'reducer') out.add(n.name);
      if (step?.kind === 'derived') readsOf(step.value, of, new Set([...seen, n.name])).forEach((x) => out.add(x));
    }
    childrenOf(n).forEach(visit);
  };
  visit(code);
  return out;
}

const writesIn = (code: t.Node, out = new Set<string>()): Set<string> => {
  if (isWriteCall(code) && t.isIdentifier(code.arguments[0])) out.add(code.arguments[0].name);
  childrenOf(code).forEach((c) => writesIn(c, out));
  return out;
};

export const FAULTS = {
  // ---- state ----
  'start-value-changed': onStep('state', 'starts state with another value', (s) => ((s.kind === 'cell' || s.kind === 'box' || s.kind === 'reducer') && s.init ? [put(s.init, other(s.init), `${s.name} = ${text(s.init)}`)] : [])),
  'write-left-out': inCode('state', 'does not store a value', (n) => (isWriteCall(n) ? [put(n, nothing(), text(n))] : [])),
  'other-value-written': inCode('state', 'stores another value', (n) => (isWriteCall(n) ? [put(n.arguments[1]!, other(n.arguments[1] as t.Expression), text(n))] : [])),
  'read-after-the-write': inCode('state', 'works a value out again after the state it reads was changed', (n, { of }) =>
    statements(n).flatMap((s, i, all) => {
      const d = t.isVariableDeclaration(s, { kind: 'const' }) && s.declarations.length === 1 ? s.declarations[0]! : null;
      if (!d?.init || !t.isIdentifier(d.id)) return [];
      const { init, id } = d;
      const reads = readsOf(init, of);
      const from = all.findIndex((x, k) => k > i && [...writesIn(x)].some((w) => reads.has(w)));
      if (from < 0) return [];
      return all.slice(from + 1).flatMap((x) => usesIn(x, id.name).map((use) => put(use, init, `${id.name} in ${text(t.isExpressionStatement(x) ? x.expression : id)}`)));
    }),
  ),
  'provided-value-left-out': onStep('state', 'does not give a context', (s) => (s.kind === 'provide' ? [take(s, s.context)] : [])),
  'exposed-member-left-out': onStep('state', 'does not hand a member to a ref', (s) => (s.kind === 'expose' ? s.members.properties.map((p) => take(p, text((p as t.ObjectProperty).key ?? s.members))) : [])),

  // ---- handlers, functions and values ----
  'call-left-out': inCode('handlers', 'does not make a call', (n, { parent }) => (isCall(n) && !isWriteCall(n) && !isLatestCall(n) && forItsEffect(n, parent) ? [put(n, nothing(), text(n))] : [])),
  'call-added': inCode('handlers', 'does something React does not', (n) => (t.isFunction(n) && t.isBlockStatement(n.body) ? [put(n.body, { ...n.body, body: [t.expressionStatement(t.callExpression(t.identifier('alert'), [t.stringLiteral('x')])), ...n.body.body] }, `${n.params.length} parameters`)] : [])),
  'assignment-left-out': inCode('handlers', 'does not store something in a ref or a local', (n, { parent }) => (t.isAssignmentExpression(n) && forItsEffect(n, parent) ? [put(n, nothing(), text(n.left))] : [])),
  'statements-swapped': inCode('handlers', 'does two things in the other order', (n) =>
    statements(n).flatMap((s, i, all) => {
      const next = all[i + 1];
      if (!next || !acts(s) || !acts(next)) return [];
      const stores = (x: t.Statement): boolean => isWriteCall(bare((x as t.ExpressionStatement).expression));
      // two different pieces of state can be written in any order
      if (stores(s) && stores(next)) return [];
      return [put(n, { ...n, [t.isBlockStatement(n) ? 'body' : 'consequent']: [...all.slice(0, i), next, s, ...all.slice(i + 2)] }, `${text((s as t.ExpressionStatement).expression)} and ${text((next as t.ExpressionStatement).expression)}`)];
    }),
  ),
  'argument-left-out': inCode('handlers', 'leaves out the last argument of a call', (n) => {
    if (!isCall(n) || MARKS.has(text(n.callee)) || !n.arguments.length) return [];
    const last = n.arguments.at(-1)!;
    if (t.isIdentifier(last, { name: 'undefined' }) || (t.isNumericLiteral(last, { value: 0 }) && /setTimeout$/.test(text(n.callee)))) return [];
    return [take(last, text(n))];
  }),
  'condition-turned': inCode('handlers', 'does something when it should not, and the other way round', (n) => (t.isIfStatement(n) || t.isConditionalExpression(n) ? [put(n.test, t.unaryExpression('!', n.test), text(n.test))] : [])),
  'condition-left-out': inCode('handlers', 'does something whether its condition holds or not', (n) => (t.isIfStatement(n) && !n.alternate ? [put(n, n.consequent, text(n.test))] : [])),
  'early-return-left-out': inCode('handlers', 'goes on where it should stop', (n) => {
    const only = t.isIfStatement(n) && !n.alternate ? (t.isBlockStatement(n.consequent) ? n.consequent.body.at(-1) : n.consequent) : null;
    return t.isReturnStatement(only) && !only.argument ? [put(n, t.emptyStatement(), text((n as t.IfStatement).test))] : [];
  }),
  'comparison-changed': inCode('handlers', 'compares in another way', (n) => (t.isBinaryExpression(n) && COMPARED[n.operator] ? [put(n, { ...n, operator: COMPARED[n.operator]! }, text(n))] : [])),
  'and-for-or': inCode('handlers', 'takes “and” for “or”, or the other way round', (n) => (t.isLogicalExpression(n) && n.operator !== '??' ? [put(n, { ...n, operator: n.operator === '&&' ? '||' : '&&' }, text(n))] : [])),
  'empty-for-missing': inCode('handlers', 'takes any empty value for a missing one', (n) => (t.isLogicalExpression(n, { operator: '??' }) ? [put(n, { ...n, operator: '||' }, text(n))] : [])),
  'negation-left-out': inCode('handlers', 'gives a value where its opposite belongs', (n, { parent }) => (t.isUnaryExpression(n, { operator: '!' }) && !(parent && 'test' in parent && parent.test === n) ? [put(n, n.argument, text(n))] : [])),
  'sign-turned': inCode('handlers', 'adds where it should take away, or the other way round', (n) => (t.isBinaryExpression(n) && (n.operator === '+' || n.operator === '-') ? [put(n, { ...n, operator: n.operator === '+' ? '-' : '+' }, text(n))] : [])),
  'number-changed': inCode('handlers', 'uses another number', (n, { parent }) => (t.isNumericLiteral(n) && !isKey(n, parent) ? [put(n, other(n), text(n))] : [])),
  'text-changed': inCode('handlers', 'uses another text', (n, { parent }) => (t.isStringLiteral(n) && !isKey(n, parent) ? [put(n, other(n), text(n))] : [])),
  'missing-function-called': inCode('handlers', 'calls a function that may not be given', (n, { of }) =>
    t.isOptionalCallExpression(n) && n.optional && t.isIdentifier(bare(n.callee)) && isOptional((bare(n.callee) as t.Identifier).name, of) ? [put(n, t.callExpression(n.callee, n.arguments), text(n))] : [],
  ),
  'wait-left-out': inCode('handlers', 'does not wait', (n) => (t.isAwaitExpression(n) ? [put(n, n.argument, text(n.argument))] : [])),
  'catch-left-out': inCode('handlers', 'lets an error through', (n) => (t.isTryStatement(n) && n.handler ? [put(n, n.finalizer ? { ...n, handler: null } : n.block, 'try')] : [])),
  'spread-left-out': inCode('handlers', 'leaves out what a spread puts in', (n) => (t.isSpreadElement(n) ? [take(n, text(n.argument))] : [])),

  // ---- effects ----
  'effect-left-out': onStep('effects', 'does not run an effect', (s) => (s.kind === 'effect' || s.kind === 'run' ? [take(s, s.kind)] : [])),
  'cleanup-left-out': onStep('effects', 'does not clean up after an effect', (s) => (s.kind === 'effect' ? s.body.body.filter((x) => t.isReturnStatement(x) && x.argument).map((x) => take(x, 'cleanup')) : [])),
  'dependency-left-out': onStep('effects', 'does not run an effect again for a change', (s) =>
    s.kind === 'effect' && Array.isArray(s.deps) ? (s.deps as t.Expression[]).map((d) => put(s, { ...s, deps: s.deps.length > 1 ? (s.deps as t.Expression[]).filter((x) => x !== d) : 'mount' }, text(d))) : [],
  ),
  'effect-after-every-render': onStep('effects', 'runs an effect after every render', (s) => (s.kind === 'effect' && s.deps !== 'every' ? [put(s, { ...s, deps: 'every' }, 'effect')] : [])),
  'effect-after-the-paint': onStep('effects', 'lets the page show before an effect has run', (s) => (s.kind === 'effect' && s.when === 'before-paint' ? [put(s, { ...s, when: 'after-paint' }, 'effect')] : [])),

  // ---- view ----
  'part-left-out': onNode('leaves out a part', (n, { siblings }) => (siblings.includes(n) && !(n.kind === 'text' && !n.value) ? [take(n, n.kind)] : [])),
  'parts-swapped': onNode('shows two parts in the other order', (n) => {
    if (!('children' in n)) return [];
    return n.children.slice(1).flatMap((b, i) => {
      const a = n.children[i]!;
      if (a.kind === b.kind && a.kind === 'text') return [];
      return [put(n, { ...n, children: [...n.children.slice(0, i), b, a, ...n.children.slice(i + 2)] }, `${a.kind} and ${b.kind}`)];
    });
  }),
  'element-renamed': onNode('uses another element', (n) => (n.kind === 'element' ? [put(n, { ...n, tag: n.tag === 'section' ? 'article' : 'section' }, n.tag)] : [])),
  'element-added': onNode('puts an element around another one', (n) => (n.kind === 'element' ? [put(n, { kind: 'element', tag: 'span', ref: null, motion: null, attrs: [], events: [], children: [n], at: n.at } satisfies FormNode, n.tag)] : [])),
  'shown-text-changed': onNode('shows another text', (n) => (n.kind === 'text' && n.value.trim() ? [put(n, { ...n, value: `${n.value}x` }, n.value)] : [])),
  'branch-turned': onNode('shows a part when it should not', (n) => (n.kind === 'when' ? n.branches.flatMap((b) => (b.test ? [put(b.test, t.unaryExpression('!', b.test), text(b.test))] : [])) : [])),
  'branch-left-out': onNode('leaves out what shows in one case', (n) => (n.kind === 'when' ? n.branches.flatMap((b) => (b.children.length ? [put(b, { ...b, children: [] }, b.test ? text(b.test) : 'otherwise')] : [])) : [])),
  'key-is-the-place': onNode('knows rows again by their place', (n) => (n.kind === 'each' && n.key && !t.isIdentifier(bare(n.key), { name: n.index ?? '' }) ? [put(n, { ...n, key: null }, text(n.key))] : [])),
  'ref-left-out': onNode('does not keep an element', (n) => ((n.kind === 'element' || n.kind === 'component') && n.ref ? [put(n, { ...n, ref: null }, text(n.ref))] : [])),
  'fallback-left-out': onNode('shows nothing where a slot is not filled', (n) => (n.kind === 'slot' && n.fallback.length ? [put(n, { ...n, fallback: [] }, n.name)] : [])),
  'attribute-left-out': onAttr('leaves out an attribute or prop', (a) => (a.value !== true && t.isIdentifier(bare(a.value), { name: 'undefined' }) ? [] : [take(a, a.name)])),
  'attribute-changed': onAttr('gives an attribute or prop another value', (a) => {
    // `$…` are the reader's own marks, and a list around a class or a style is still the same class and style
    if (a.name === '...' || a.name.startsWith('$')) return [];
    const value = a.value === true ? t.booleanLiteral(false) : /^(class|className|style)$/.test(a.name) ? t.stringLiteral(a.name === 'style' ? 'color: red' : 'x') : other(a.value);
    return [put(a, { ...a, value }, a.name)];
  }),
  'class-left-out': onAttr('leaves out a class', (a) => {
    if (!/^class(Name)?$/.test(a.name) || a.value === true || !t.isStringLiteral(bare(a.value))) return [];
    const all = words((bare(a.value) as t.StringLiteral).value);
    return all.filter((w, i) => all.indexOf(w) === i).map((w) => put(a, { ...a, value: t.stringLiteral(all.filter((x) => x !== w).join(' ')) }, w));
  }),
  'style-left-out': onAttr('leaves out a style', (a) => (a.name === 'style' && a.value !== true && t.isObjectExpression(bare(a.value)) ? (bare(a.value) as t.ObjectExpression).properties.map((p) => take(p, 'style')) : [])),
  'event-left-out': onEvent('does not listen to an event', (e) => [take(e, e.name)]),
  'event-renamed': onEvent('listens to another event', (e) => [put(e, { ...e, name: e.name === 'click' ? 'dblclick' : e.name === 'onSelect' ? 'onPick' : 'click' }, e.name)]),
  'modifier-left-out': onEvent('leaves out what a modifier does', (e) => e.first.map((m) => put(e, { ...e, first: e.first.filter((x) => x !== m) }, m))),
  'modifier-added': onEvent('stops what the browser does by itself', (e, n) => (n.kind === 'element' && !e.first.includes('prevent') ? [put(e, { ...e, first: ['prevent', ...e.first] }, e.name)] : [])),
  'event-caught-early': onEvent('hears an event before the elements inside do', (e, n) => (n.kind === 'element' && n.children.length && !e.capture ? [put(e, { ...e, capture: true }, e.name)] : [])),

  // ---- props ----
  'prop-left-out': onProp('does not take a prop', (p, of) => (uses(p, of) ? [take(p, p.name)] : [])),
  'default-left-out': onProp('has no default for a prop', (p, of) => (p.fallback && uses(p, of) ? [put(p, { ...p, fallback: null }, p.name)] : [])),
  'default-changed': onProp('has another default for a prop', (p, of) => (p.fallback && uses(p, of) ? [put(p, { ...p, fallback: other(p.fallback) }, p.name)] : [])),
} satisfies Record<string, Kind>;

export type FaultKind = keyof typeof FAULTS;

const isKey = (n: t.Node, parent: t.Node | null): boolean => (t.isObjectProperty(parent) && parent.key === n) || (t.isMemberExpression(parent) && parent.property === n && t.isStringLiteral(n));

function uses(p: FormProp, of: Owner): boolean {
  const names = usedNames(of);
  return names.has(p.name) || names.has(propLocal(p.name));
}

/** The places in a statement that read a local. */
function usesIn(code: t.Node, name: string): t.Node[] {
  const out: t.Node[] = [];
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (t.isIdentifier(n, { name }) && !(t.isMemberExpression(parent) && parent.property === n && !parent.computed) && !(t.isObjectProperty(parent) && (parent.key === n || parent.shorthand))) out.push(n);
    childrenOf(n).forEach((c) => visit(c, n));
  };
  visit(code, null);
  return out;
}

/** Every place of a form a fault can be planted at. */
function sitesOf(unit: FormUnit): Site[] {
  const out: Site[] = [];
  const codeIn = (of: Owner | null, root: t.Node | null): void => {
    const visit = (node: t.Node, parent: t.Node | null): void => {
      if (t.isTSType(node) || t.isTSTypeAnnotation(node)) return;
      out.push({ on: 'code', node, parent, of });
      childrenOf(node).forEach((c) => visit(c, node));
    };
    if (root) visit(root, null);
  };
  unit.module.forEach((s) => codeIn(null, s));
  unit.contexts.forEach((c) => codeIn(null, c.fallback));
  for (const of of [...unit.components, ...unit.hooks]) {
    const code = (root: t.Node | null): void => codeIn(of, root);
    if ('props' in of) for (const prop of of.props) out.push({ on: 'prop', prop, of });
    for (const step of of.steps) {
      out.push({ on: 'step', step, of });
      // where a cell starts is a kind of its own
      if (step.kind !== 'cell' && step.kind !== 'box') codeOf(step).forEach(code);
    }
    if ('returns' in of) code(of.returns);
    if (!('view' in of)) continue;
    const nodes = (all: readonly FormNode[]): void => all.forEach((n) => view(n, all));
    const view = (node: FormNode, siblings: readonly FormNode[]): void => {
      out.push({ on: 'node', node, of, siblings });
      const attrs = node.kind === 'component' ? node.props : node.kind === 'element' || node.kind === 'presence' ? node.attrs : [];
      for (const attr of attrs) {
        out.push({ on: 'attr', attr, node, of });
        // a plain value is what 'attribute-changed' changes
        if (attr.value !== true && !t.isLiteral(bare(attr.value))) code(attr.value);
      }
      if (node.kind === 'element' || node.kind === 'component') {
        for (const event of node.events) {
          out.push({ on: 'event', event, node, of });
          code(event.handler);
        }
      }
      if (node.kind === 'value') code(node.expr);
      if (node.kind === 'each') code(node.list);
      if (node.kind === 'component') node.slots.forEach((s) => nodes(s.children));
      else if (node.kind === 'when') node.branches.forEach((b) => (b.test && code(b.test), nodes(b.children)));
      else if (node.kind === 'slot') nodes(node.fallback);
      else if ('children' in node) nodes(node.children);
    };
    view(of.view, []);
  }
  return out;
}

const placeOf = (site: Site, unit: FormUnit): At | null => {
  if (site.on !== 'code') return site.on === 'step' ? site.step.at : site.on === 'prop' ? site.prop.at : site.on === 'node' ? site.node.at : site.on === 'attr' ? site.attr.at : site.event.at;
  const { loc } = site.node;
  return loc ? { file: unit.file, line: loc.start.line, column: loc.start.column, endLine: loc.end.line, endColumn: loc.end.column } : null;
};

/** Every form that differs from this one by a single fault of the given kinds. */
export function* faultsOf(unit: FormUnit, kinds: readonly FaultKind[] = Object.keys(FAULTS) as FaultKind[]): Generator<Fault> {
  const sites = sitesOf(unit);
  for (const kind of kinds) {
    for (const site of sites) {
      for (const planted of (FAULTS[kind] as Kind).at(site)) {
        const after = changed(unit, planted);
        // a fault that is not in the form would test nothing, and say that it did
        if (!after) throw new Error(`the ${kind} fault at ${planted.was} is not in the form`);
        yield { kind, what: planted.was, at: placeOf(site, unit), unit: after };
      }
    }
  }
}
