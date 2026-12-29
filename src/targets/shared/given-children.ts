import * as t from '@babel/types';
import type { AttrNode, ComponentIR, ElementNode, TNode } from '../../ir/model.js';
import { renderProp } from '../../ir/render-props.js';
import { templateExpressions } from './inline.js';

/**
 * Whether children were given (`children ? <div>{children}</div> : <em>empty</em>`), across the use and the component.
 * React hands children over as a value: `<Card>{on && <p/>}</Card>` gives `false` while `on` is false, and a Card that
 * passes its own `{children}` on gives what it was given. A slot, a snippet and projected content are there as soon as
 * something is written between the tags, so the use has to say when there is nothing.
 */

/** The component's children, where they are markup (a render function is called, not asked for). */
export function markupChildren(comp: ComponentIR): string | null {
  const prop = comp.props.find((p) => p.kind === 'children');
  return prop && !renderProp(comp, prop.key) ? prop.local : null;
}

/** How code asks: `children ? …` (true of what shows something), `children != null` (true of `false` as well). */
export type Question = 'truthy' | 'nullish' | 'other';

const isNothing = (e: t.Node): boolean => t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' });

/**
 * Every place the component reads its children besides showing them, and what it asks there. `answered`: tests of the
 * template that the target answers in a form of its own.
 */
export function questions(comp: ComponentIR, answered: ReadonlySet<t.Node> = new Set()): Set<Question> {
  const local = markupChildren(comp);
  const found = new Set<Question>();
  if (!local) return found;
  const isChildren = (n: t.Node): boolean => t.isIdentifier(n) && comp.refs.get(n) === local;
  const ask = (above: t.Node[], n: t.Node, asTest: boolean): Question => {
    const parent = above.at(-1);
    if (!parent) return asTest ? 'truthy' : 'other';
    if (t.isLogicalExpression(parent) && parent.left === n) return parent.operator === '??' ? 'nullish' : 'truthy';
    if (t.isConditionalExpression(parent) && parent.test === n) return 'truthy';
    if (t.isUnaryExpression(parent, { operator: '!' }) || (t.isIfStatement(parent) && parent.test === n)) return 'truthy';
    if (t.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operator) && (isNothing(parent.left) || isNothing(parent.right))) return 'nullish';
    // `open && children`, where the whole is a test
    return t.isLogicalExpression(parent) && parent.right === n ? ask(above.slice(0, -1), parent, asTest) : 'other';
  };
  const look = (root: t.Node, asTest: boolean): void => {
    if (isChildren(root)) {
      found.add(ask([], root, asTest));
      return;
    }
    t.traverse(root, (n, ancestors) => {
      if (!isChildren(n)) return;
      const above = ancestors.map((a) => a.node);
      const parent = above.at(-1);
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
      found.add(ask(above, n, asTest));
    });
  };
  const tests = new Set<t.Node>();
  const testsOf = (n: TNode): void => {
    if (n.type === 'if') for (const b of n.branches) if (b.test) tests.add(b.test);
    for (const c of childNodes(n)) testsOf(c);
  };
  testsOf(comp.template);
  for (const e of templateExpressions(comp.template)) if (!answered.has(e)) look(e, tests.has(e));
  for (const item of comp.items) {
    for (const value of Object.values(item)) for (const v of Array.isArray(value) ? value : [value]) if (t.isNode(v)) look(v, false);
  }
  return found;
}

function childNodes(n: TNode): TNode[] {
  if (n.type === 'if') return n.branches.flatMap((b) => b.children);
  if (n.type === 'slot') return n.fallback;
  if (n.type === 'element') return [...n.children, ...n.attrs.flatMap((a) => (a.kind === 'slotProp' ? a.children : []))];
  return 'children' in n && Array.isArray(n.children) ? n.children : [];
}

const isLayout = (n: TNode): boolean => n.type === 'text' && !n.value.trim() && n.value.includes('\n');

/** Whether a branch of written children shows something for certain. */
const shows = (children: TNode[]): boolean => children.some((c) => c.type === 'element' || (c.type === 'text' && !isLayout(c)) || c.type === 'fragment');

/** The elements of a component's template that hand its own children on (`<Panel>{children}</Panel>`). */
export function handsChildrenTo(comp: ComponentIR): ElementNode[] {
  const local = markupChildren(comp);
  const out: ElementNode[] = [];
  const visit = (n: TNode): void => {
    if (n.type === 'element' && /^[A-Z]/.test(n.tag)) {
      const written = n.children.filter((c) => !isLayout(c));
      if (written.length === 1 && written[0]?.type === 'slot' && written[0].prop === local) out.push(n);
    }
    childNodes(n).forEach(visit);
  };
  if (local) visit(comp.template);
  return out;
}

/** What each component asks, noted before any is printed: a printer writes `children` in its own words in place. */
const NOTED = new WeakMap<ComponentIR, { asked: Set<Question>; on: ElementNode[] }>();

export function noteQuestions(comps: Iterable<ComponentIR>): void {
  for (const comp of comps) NOTED.set(comp, { asked: questions(comp), on: handsChildrenTo(comp) });
}

type ChildOfAny = (parent: ComponentIR, tag: string) => ComponentIR | null;

/** What the component asks of its children, itself or through a component it hands them on to. */
export function questionsThrough(comp: ComponentIR, childOfAny: ChildOfAny, seen: Set<ComponentIR> = new Set()): Set<Question> {
  if (seen.has(comp)) return new Set();
  seen.add(comp);
  const noted = NOTED.get(comp);
  const found = new Set(noted?.asked ?? questions(comp));
  for (const n of noted?.on ?? handsChildrenTo(comp)) {
    const child = childOfAny(comp, n.tag);
    if (child) for (const q of questionsThrough(child, childOfAny, seen)) found.add(q);
  }
  return found;
}

/** What a use writes between a component's tags: always something, nothing, or something while a test holds. */
export type Given = { is: 'always' } | { is: 'never' } | { is: 'while'; test: t.Expression; /** what is given otherwise: null or undefined (`on ? <p/> : null`, own children handed on), or `false` (`on && <p/>`) */ else: 'nothing' | 'false' };

/**
 * What the use gives as children. `own` is the component the use is written in: its own children, handed on, are there
 * while it was given some.
 */
export function givenBy(n: ElementNode, own: ComponentIR): Given {
  if (n.attrs.some((a) => (a.kind === 'slotProp' || a.kind === 'expr' || a.kind === 'static') && a.name === 'children')) return { is: 'always' };
  const written = n.children.filter((c) => !isLayout(c));
  const [only] = written;
  if (!only) return n.attrs.some((a) => a.kind === 'spread') ? { is: 'always' } : { is: 'never' };
  // several children are a list to React, which is something whatever is in it
  if (written.length > 1) return { is: 'always' };
  if (only.type === 'slot' && !only.args?.length && !only.fallback.length && only.prop === markupChildren(own)) {
    const id = t.identifier(only.prop);
    own.refs.set(id, only.prop);
    return { is: 'while', test: id, else: 'nothing' };
  }
  if (only.type !== 'if' || !only.branches.every((b) => b.test && shows(b.children))) return { is: 'always' };
  const tests = only.branches.map((b) => b.test!);
  return { is: 'while', test: tests.reduce((a, b) => t.logicalExpression('||', a, b)), else: only.leavesNothing ? 'nothing' : 'false' };
}

/**
 * The slot attribute that says when the children are there (`<template v-if="on" #default>`, `children={on ? … :
 * undefined}`), for a component that asks for them; null where the tags already say it.
 */
export function childrenWhile(n: ElementNode, own: ComponentIR, receiver: ComponentIR | null, childOfAny: ChildOfAny): Extract<AttrNode, { kind: 'slotProp' }> | null {
  if (!receiver) return null;
  const asked = questionsThrough(receiver, childOfAny);
  if (!asked.has('truthy') && !asked.has('nullish')) return null;
  const given = givenBy(n, own);
  // `children != null` is true of the `false` that `on && <p/>` leaves
  if (given.is !== 'while' || (given.else === 'false' && asked.has('nullish'))) return null;
  return { kind: 'slotProp', name: 'children', children: n.children, when: given.test };
}

/**
 * Why a use cannot say it: `<Card>{on && <p/>}</Card>` gives `false`, and a Card that asks both `children && …` and
 * `children != null` gets a no and a yes, where a slot is there or not.
 */
export function givenBothWays(n: ElementNode, own: ComponentIR, receiver: ComponentIR | null, childOfAny: ChildOfAny): string | null {
  if (!receiver) return null;
  const asked = questionsThrough(receiver, childOfAny);
  const given = asked.has('truthy') && asked.has('nullish') ? givenBy(n, own) : null;
  if (given?.is !== 'while' || given.else !== 'false') return null;
  return `<${n.tag}> asks for its children both by whether they show something and by whether they are null, and what is written here is false while its test fails, which is a no and a yes in React. Here they count as given all the time. Write "test ? … : null" to give none.`;
}
