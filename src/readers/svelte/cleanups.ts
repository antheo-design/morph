import * as t from '@babel/types';
import { chainOf } from '../../form/live/uses.js';
import { constant, id, isCall, isFunc, member, statement } from '../../form/live/tree.js';
import { asWrite, LATEST } from '../../form/names.js';
import { codeKey } from '../../form/same.js';
import { childrenOf, inScope, unwrap } from '../../form/scope.js';
import type { FormStep, NameKind } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import type { Site } from './site.js';

type Effect = Extract<FormStep, { kind: 'effect' }>;

/** One read of the component's state in a cleanup, with all the members read out of it. */
interface Read {
  name: string;
  chain: t.Expression;
  /** puts what was kept in the place of the name */
  put(value: t.Expression): void;
}

const STATE: ReadonlySet<NameKind> = new Set<NameKind>(['cell', 'derived', 'prop', 'rest', 'hook', 'context']);

/**
 * The cleanup of an `$effect` sees every value as it was before the change that makes the effect run again: the room it
 * leaves is the one it joined. A read in the form gives the latest value, so what a cleanup reads is kept for it: beside the
 * cleanup when the effect follows it, and otherwise in a box that is filled once every cleanup of a change has run.
 */
export function keepForCleanups(effects: readonly { step: Effect; at: t.Node }[], s: Site): void {
  const boxes = new Map<string, { box: string; last: Effect }>();
  for (const { step, at } of effects) {
    // with nothing to follow it is cleaned up once, at the end, when nothing changes any more
    if (step.deps === 'mount' || step.deps === 'every') continue;
    for (const { code, block, before } of cleanupsOf(step.body, (name) => s.table.kinds.get(name) === 'function')) {
      const through = [...calledIn(code, s)].find(([, read]) => read !== null);
      if (through) {
        const [name, read] = through;
        s.report.loseAll('svelte-effect-cleanup', `The cleanup of this effect calls ${name}, which reads ${read}. Svelte gives it the value from before the change, and the form the latest one; hand ${read} to ${name}, or read it in the effect.`, at);
        continue;
      }
      const followed = followedBy(step, code);
      const reads = readsIn(code, s);
      const kept: t.Statement[] = [];
      for (const name of new Set(reads.map((r) => r.name))) {
        const all = reads.filter((r) => r.name === name);
        if (all.every((r) => followed.has(codeKey(r.chain))) && !writes(step.body, name)) {
          const then = s.fresh(`${name}Then`);
          kept.push(constant(then, id(name)));
          all.forEach((r) => r.put(id(then)));
          continue;
        }
        const box = boxes.get(name)?.box ?? s.table.claim(`${name}Before`, 'box');
        boxes.set(name, { box, last: step });
        all.forEach((r) => r.put(member(id(box), 'current')));
      }
      block.body.splice(block.body.indexOf(before), 0, ...kept);
    }
  }
  for (const [name, { box, last }] of boxes) {
    const { at, when } = last;
    const fill: Effect = { kind: 'effect', when, deps: [id(name)], body: t.blockStatement([statement(t.assignmentExpression('=', member(id(box), 'current') as t.MemberExpression, id(name)))]), at };
    s.steps.splice(s.steps.indexOf(last) + 1, 0, fill);
    const first = s.steps.findIndex((x) => x.kind === 'effect' && names(x.body, box));
    s.steps.splice(first, 0, { kind: 'box', name: box, init: id(name), type: null, at });
  }
}

/**
 * The functions the `return`s of an effect hand out to be run later, and where a value for each can be kept. What is only
 * worked out there, as `return subscribe(id)`, runs with the effect. `isOwn`: whether a name is a function of the component.
 */
function cleanupsOf(body: t.BlockStatement, isOwn: (name: string) => boolean): { code: t.Node; block: t.BlockStatement; before: t.Statement }[] {
  const out: { code: t.Node; block: t.BlockStatement; before: t.Statement }[] = [];
  const visit = (node: t.Node): void => {
    if (t.isFunction(node)) return;
    // `if (open) return () => …` has no block of its own to keep a value in
    if (t.isIfStatement(node)) {
      if (t.isReturnStatement(node.consequent)) node.consequent = t.blockStatement([node.consequent]);
      if (t.isReturnStatement(node.alternate)) node.alternate = t.blockStatement([node.alternate]);
    }
    if (t.isBlockStatement(node)) for (const x of [...node.body]) if (t.isReturnStatement(x) && x.argument) out.push(...handedBack(x, x.argument, node));
    childrenOf(node).forEach(visit);
  };
  const handedBack = (x: t.ReturnStatement, argument: t.Expression, block: t.BlockStatement): typeof out => {
    const given = unwrap(argument);
    if (isFunc(given)) return [{ code: given, block, before: x }];
    if (t.isConditionalExpression(given)) return [...handedBack(x, given.consequent, block), ...handedBack(x, given.alternate, block)];
    if (t.isLogicalExpression(given)) return [...handedBack(x, given.left, block), ...handedBack(x, given.right, block)];
    if (!t.isIdentifier(given)) return [];
    for (const y of block.body) {
      if (t.isFunctionDeclaration(y) && y.id?.name === given.name) return [{ code: y, block, before: y }];
      const d = t.isVariableDeclaration(y) ? y.declarations.find((z) => t.isIdentifier(z.id, { name: given.name })) : null;
      if (d?.init) return isFunc(unwrap(d.init)) ? [{ code: d.init, block, before: y }] : [];
    }
    return isOwn(given.name) ? [{ code: given, block, before: x }] : [];
  };
  visit(body);
  return out;
}

function readsIn(code: t.Node, s: Site): Read[] {
  const above: t.Node[] = [];
  const out: Read[] = [];
  walkCode(code, {
    enter: (n) => void above.unshift(n),
    leave: () => void above.shift(),
    name(n, place) {
      if (!t.isIdentifier(n) || place.role !== 'read' || inScope(place.scope, n.name) || !STATE.has(s.table.kinds.get(n.name)!)) return;
      const around = above[0] === n ? above.slice(1) : above;
      const { whole, keys, above: outer } = chainOf({ node: n, above: around });
      const [up] = outer;
      // `$latest(n)` belongs to a write, and `$write(n, …)` names no value
      if (isCall(up) && t.isIdentifier(up.callee) && (up.callee.name === LATEST || (asWrite(up) && up.arguments[0] === whole))) return;
      const kind = s.table.kinds.get(n.name)!;
      const isCalled = isCall(up) && up.callee === whole;
      // a function the parent or a context gave is the same one; a method of a value belongs to the value
      if (isCalled && (kind === 'prop' || kind === 'context' || kind === 'hook' || kind === 'rest') && !(keys.length && METHOD.has(String(keys.at(-1))))) return;
      out.push({ name: n.name, chain: (isCalled && isCall(up) && keys.length ? (whole as t.MemberExpression).object : whole) as t.Expression, put: (value) => ((shorthandOf(place.parent)), place.replace(value)) });
    },
  });
  return out;
}

function shorthandOf(parent: t.Node | null): void {
  if (t.isObjectProperty(parent)) parent.shorthand = false;
}

/** Methods of texts, numbers and lists that only read them. */
const METHOD: ReadonlySet<string> = new Set('at concat endsWith entries every filter find findIndex findLast flat flatMap forEach get has includes indexOf join keys length map padEnd padStart reduce replace replaceAll slice some split startsWith toFixed toLowerCase toString toUpperCase trim values'.split(' '));

/** The functions of the component a cleanup calls, each with a piece of state it reads, or null. */
function calledIn(code: t.Node, s: Site): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const visit = (node: t.Node): void => {
    walkCode(node, {
      name(n, place) {
        if (place.role !== 'read' || inScope(place.scope, n.name) || s.table.kinds.get(n.name) !== 'function' || out.has(n.name)) return;
        out.set(n.name, null);
        const step = s.steps.find((x) => x.kind === 'function' && x.name === n.name);
        if (step?.kind !== 'function') return;
        const [read] = readsIn(step.node, s);
        if (read) out.set(n.name, read.name);
        else visit(step.node);
      },
    });
  };
  visit(code);
  return out;
}

/** What an effect follows, by its code, without what only its cleanup reads: it was last run for these values. */
function followedBy(step: Effect, cleanup: t.Node): Set<string> {
  if (Array.isArray(step.deps)) return new Set(step.deps.map((d) => codeKey(d)));
  const out = new Set<string>();
  const visit = (node: t.Node): void => {
    if (node === cleanup || (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: LATEST }))) return;
    if (t.isIdentifier(node) || t.isMemberExpression(node)) out.add(codeKey(node));
    childrenOf(node).forEach(visit);
  };
  visit(step.body);
  return out;
}

function writes(code: t.Node, name: string): boolean {
  let found = false;
  t.traverseFast(code, (n) => void (found ||= asWrite(n)?.cell === name));
  return found;
}

function names(code: t.Node, name: string): boolean {
  let found = false;
  t.traverseFast(code, (n) => void (found ||= t.isIdentifier(n, { name })));
  return found;
}
