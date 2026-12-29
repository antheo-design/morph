import * as t from '@babel/types';
import { asLatest, asWrite } from '../../../form/names.js';
import { childrenOf, isTypeOnly, unwrap } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormNode, FormStep } from '../../../form/types.js';
import { walkCode, walkComponent } from '../../../form/walk.js';
import { Facts } from './facts.js';
import { followed, listOf, type Followed } from './follow.js';
import { methodOf } from './held.js';
import type { Hooks } from './hooks.js';
import { cleanupOrder, inOrder } from './order.js';
import { isPure } from './pure.js';
import type { Asked } from './remedy.js';
import { membersFollowed } from './replaced.js';

type Effect = Extract<FormStep, { kind: 'effect' }>;

/**
 * Lists for what follows its own reads. A framework that tracks reads knows when a value or an effect is out of date; React
 * has to be told, so what is tracked is written down (follow.ts). Vue's plain watchers run before the page changes, and the
 * first moment React has after a change is just after it, before anything is painted.
 */
export function effects(of: FormComponent | FormHook, hooks: Hooks, asked: Asked): void {
  const facts = new Facts(of, asked.source);
  for (const s of of.steps) {
    if (s.kind === 'derived' && s.memo && !s.deps) {
      if (isCheap(s.value)) s.memo = false;
      else s.deps = listOf(followed(s.value, facts), false).deps;
    }
    if (s.kind !== 'effect') continue;
    if (s.deps === 'tracked') s.deps = tracked(s, facts, hooks, asked);
    else if (s.deps === 'every' && s.when !== 'render') asked.note('react-every-render', 'This runs whenever the component is drawn. React also draws it when only its parent has changed, so it runs more often than in the source.', s.at);
    if (s.when === 'before-update') {
      if (readsPage(s, of)) asked.note('react-before-update', 'The source runs this before it changes the page, React just after: what it reads from the page is the new content already.', s.at);
    }
  }
  inOrder(of);
  cleanupOrder(of, facts, asked);
}

function tracked(s: Effect, facts: Facts, hooks: Hooks, asked: Asked): t.Expression[] | 'mount' {
  const own = new Set<string>();
  const everything = followed(s.body, facts);
  notFollowed(everything, s, facts, hooks, asked);
  const all = everything.filter((f) => {
    if (f.only) return false;
    if (!startsAgain(f, s.body, facts)) return true;
    own.add(f.name);
    return false;
  }).map((f): Followed => {
    const { path, off } = membersFollowed(f.name, f.path, facts, hooks);
    const [read, told] = [[f.name, ...f.path].join('.'), [f.name, ...path].join('.')];
    if (off === 'more') asked.note('react-effect-member', `This effect reads ${read}. The source runs it again when that changes or another object takes the place of ${told}, React also when anything else in ${told} changes.`, s.at);
    if (off === 'less') asked.note('react-effect-member', `This effect reads ${read}. The source also runs it again when another object takes the place of ${[f.name, ...f.path.slice(0, -1)].join('.')} and ${f.path.at(-1)} is the same in it; React does not.`, s.at);
    return { ...f, path };
  });
  for (const name of own) {
    asked.note('react-effect-own-write', `This effect changes ${name}, which it also reads. The source does not run it again for its own change and React would, so React is not told to follow ${name}: a change from somewhere else does not run it either.`, s.at);
  }
  const { deps, more } = listOf(all, true);
  for (const name of more) {
    asked.note('react-effect-more', `This effect reads ${name} only under a condition of its own code. In React it runs for every change of ${name}.`, s.at);
  }
  return deps.length ? deps : 'mount';
}

/** Says what the source may follow in code that is called and not seen, where a list for React has no name for it. */
function notFollowed(all: readonly Followed[], s: Effect, facts: Facts, hooks: Hooks, asked: Asked): void {
  const listed = new Set(all.filter((f) => !f.only).map((f) => f.name));
  for (const f of all) {
    if (f.only === 'hook') {
      const step = facts.of.steps.find((x): x is Extract<FormStep, { kind: 'hook' }> => x.kind === 'hook' && x.names.includes(f.name));
      const given = step && hooks.givenAs(step, f.name, f.path);
      const fn = given && !given.member.length ? given.facts.functions.get(given.name) : undefined;
      const reads = fn ? given!.facts.readBy(fn.node).filter((n) => given!.facts.changes(n)) : [];
      if (reads.length) asked.note('react-effect-inside', `This effect calls ${[f.name, ...f.path].join('.')}, which reads ${reads.join(' and ')} inside its hook. The source runs the effect again when that changes, React does not.`, s.at);
    }
    if (f.only === 'callback' && !listed.has(f.name)) {
      asked.note('react-effect-inside', `A function this effect gives to ${nameOf(f.by)} reads ${f.name}. If that calls it at once, the source runs the effect again when ${f.name} changes; React does not.`, s.at);
    }
  }
}

const nameOf = (callee: t.Node | undefined): string => (t.isIdentifier(callee) ? callee.name : ((callee && methodOf(callee)) ?? 'other code'));

/**
 * Whether a write in an effect gives something it follows a new value every time it runs, so in React it would never stop. A
 * value that comes out the same the second time is fine: React does not render for it.
 */
function startsAgain(f: Followed, body: t.BlockStatement, facts: Facts): boolean {
  const from = facts.kind(f.name) === 'cell' ? [f.name] : facts.sources(f.name);
  let again = false;
  walkCode(body, {
    enter(n) {
      const write = asWrite(n);
      if (write && from.includes(write.cell) && !settles(write.cell, write.value)) again = true;
    },
  });
  return again;
}

function settles(cell: string, value: t.Expression): boolean {
  const v = unwrap(value);
  if (t.isCallExpression(v) && t.isMemberExpression(v.callee) && t.isIdentifier(v.callee.object, { name: 'Math' }) && t.isIdentifier(v.callee.property) && /^(min|max)$/.test(v.callee.property.name)) return true;
  let same = isCheap(v);
  walkCode(v, {
    enter: (n) => void (asLatest(n) === cell && (same = false)),
    name: (n) => void (n.name === cell && (same = false)),
  });
  return same;
}

const CHEAP_CALLS = new Set('trim trimStart trimEnd toLowerCase toUpperCase includes startsWith endsWith indexOf lastIndexOf charAt slice padStart padEnd repeat toFixed at'.split(' '));

/** Code that makes nothing new and goes through nothing, so it is written plainly: a memo would cost more than it saves. */
export function isCheap(value: t.Expression): boolean {
  const cheap = (node: t.Node): boolean => {
    if (isTypeOnly(node)) return true;
    const e = unwrap(node);
    if (t.isObjectExpression(e) || t.isArrayExpression(e) || t.isFunction(e) || t.isNewExpression(e) || t.isRegExpLiteral(e) || t.isJSX(e)) return false;
    if (t.isCallExpression(e) || t.isOptionalCallExpression(e)) {
      const callee = unwrap(e.callee);
      const known =
        (t.isIdentifier(callee) && /^(String|Number|Boolean|parseInt|parseFloat|isNaN|isFinite|\$latest|\$looseNumber|\$looseEqual)$/.test(callee.name)) ||
        ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) &&
          t.isIdentifier(callee.property) &&
          ((t.isIdentifier(callee.object, { name: 'Math' }) && callee.property.name !== 'random') || CHEAP_CALLS.has(callee.property.name)));
      return known && childrenOf(e).every(cheap);
    }
    return childrenOf(e).every(cheap);
  };
  return isPure(value, () => false) && cheap(value);
}

/** Whether an effect asks an element of the component for something. */
function readsPage(s: Effect, of: FormComponent | FormHook): boolean {
  let found = false;
  walkCode(s.body, { name: (n) => void (of.names.get(n.name) === 'element' && (found = true)) });
  return found;
}

/**
 * An element that is always there needs no state to hold it: a ref has it from the first commit on, which is before any effect
 * runs. A state stays where the page itself shows something of it, or where the element comes and goes.
 */
export function elements(of: FormComponent, asked: Asked): void {
  const always = new Map<string, Extract<FormNode, { kind: 'element' }>>();
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (n.kind === 'group') visit(n.children);
      if (n.kind !== 'element') continue;
      const cell = heldBy(n.ref);
      if (cell) always.set(cell, n);
      visit(n.children);
    }
  };
  visit([of.view]);
  if (!always.size) return;
  const shown = shownBy(of, new Facts(of, asked.source));
  const writes: string[] = [];
  walkComponent(of, { enter: (n) => void (asWrite(n) && writes.push(asWrite(n)!.cell)) });
  for (const [cell, node] of always) {
    const at = of.steps.findIndex((s) => s.kind === 'cell' && s.name === cell);
    const step = of.steps[at];
    if (step?.kind !== 'cell' || shown.has(cell) || writes.filter((w) => w === cell).length > 1 || !startsEmpty(step.init)) continue;
    of.steps[at] = { kind: 'element', name: cell, type: withoutNull(step.type), at: step.at };
    of.names.set(cell, 'element');
    node.ref = null;
    walkComponent(of, {
      name(n, place) {
        if (n.name !== cell || place.role !== 'read') return;
        if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
        place.replace(t.memberExpression(t.identifier(cell), t.identifier('current')));
      },
    });
    node.ref = t.identifier(cell);
  }
}

/** The cell of `ref={(node) => $write(cell, node)}`. */
export function heldBy(ref: t.Expression | null): string | null {
  if (!t.isArrowFunctionExpression(ref) || ref.params.length !== 1) return null;
  const write = asWrite(ref.body);
  return write && t.isIdentifier(ref.params[0]) && t.isIdentifier(write.value, { name: ref.params[0].name }) ? write.cell : null;
}

const startsEmpty = (init: t.Expression | null): boolean => !init || t.isNullLiteral(init) || t.isIdentifier(init, { name: 'undefined' });

function withoutNull(type: t.TSType | null): t.TSType | null {
  if (!t.isTSUnionType(type)) return type;
  const left = type.types.filter((x) => !t.isTSNullKeyword(x) && !t.isTSUndefinedKeyword(x));
  return left.length === 1 ? left[0]! : t.tsUnionType(left);
}

/** The names whose value the page depends on: read while rendering, or in the list of a value or an effect. */
function shownBy(of: FormComponent, facts: Facts): Set<string> {
  const shown = new Set<string>();
  walkComponent(of, {
    // a handler, an effect or a function of the component runs later; a function given to a call may run at once
    enter: (n, place) => ((t.isFunction(n) || t.isBlockStatement(n)) && place.parent === null ? false : undefined),
    name(n) {
      shown.add(n.name);
      const fn = facts.functions.get(n.name);
      if (fn) facts.readBy(fn.node).forEach((x) => shown.add(x));
    },
  });
  return shown;
}
