import * as t from '@babel/types';
import { asWrite } from '../../form/names.js';
import type { FormComponent, FormHook } from '../../form/types.js';

type Owner = FormComponent | FormHook;

/**
 * The cells that an effect sets when the component starts: `useEffect(() => setPage(0), [query])` runs for a new component
 * whatever the page was. A component that goes on from a capsule is a new one to its framework, so such a write would undo
 * what was just restored; these cells are put back after it.
 *
 * Not the ones that take what they are set to from the page around them (a size, a media query): the new place has its
 * own, and what the effect found there is right.
 */
export function resetsOf(of: Owner): Set<string> {
  const functions = new Map<string, t.Node>();
  for (const step of of.steps) if (step.kind === 'function') functions.set(step.name, step.node.body);
  const out = new Set<string>();
  const seen = new Set<string>();

  /** Follows what runs at once, with the values the code works out on the way. */
  const follow = (body: t.Node, locals: ReadonlyMap<string, t.Node>, measured: boolean): void => {
    const known = new Map(locals);
    const measures = (node: t.Node): boolean => readsPage(node, of, known);
    const visit = (node: t.Node, inMeasured: boolean): void => {
      if (t.isFunction(node)) return; // runs later, when something calls it
      if (t.isVariableDeclarator(node) && node.init) for (const name of Object.keys(t.getBindingIdentifiers(node.id))) known.set(name, node.init);
      const write = asWrite(node);
      if (write && !inMeasured && !measures(write.value)) out.add(write.cell);
      if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
        const { name } = node.callee;
        const called = functions.get(name);
        if (called && !seen.has(name)) {
          seen.add(name);
          follow(called, new Map(), inMeasured || node.arguments.some(measures));
          seen.delete(name);
        }
      }
      const under = inMeasured || (t.isIfStatement(node) && measures(node.test)) || (t.isConditionalExpression(node) && measures(node.test)) || (t.isLogicalExpression(node) && measures(node.left));
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
        for (const one of Array.isArray(child) ? child : [child]) if (one) visit(one, under && key !== 'test');
      }
    };
    visit(body, measured);
  };
  for (const step of of.steps) if (step.kind === 'effect' && step.when !== 'render') follow(step.body, new Map(), false);
  return out;
}

/** The parts of the page around a component that are different in another place. */
const AROUND = new Set(['document', 'screen', 'navigator', 'matchMedia', 'visualViewport', 'getComputedStyle', 'innerWidth', 'innerHeight', 'devicePixelRatio', 'scrollX', 'scrollY']);
/** Of `window`, what is the same wherever the component goes on, or is there to be remembered. */
const REMEMBERED = new Set(['localStorage', 'sessionStorage', 'Date', 'Math', 'JSON', 'performance']);

function readsPage(node: t.Node, of: Owner, locals: ReadonlyMap<string, t.Node>, inside = new Set<string>()): boolean {
  if (t.isIdentifier(node)) {
    if (of.names.get(node.name) === 'element') return true;
    const local = locals.get(node.name);
    if (local) {
      if (inside.has(node.name)) return false;
      return readsPage(local, of, locals, new Set([...inside, node.name]));
    }
    return !of.names.has(node.name) && AROUND.has(node.name);
  }
  if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
    if (t.isIdentifier(node.object, { name: 'window' })) return !(t.isIdentifier(node.property) && REMEMBERED.has(node.property.name));
    return readsPage(node.object, of, locals, inside) || (node.computed && readsPage(node.property, of, locals, inside));
  }
  if (t.isObjectProperty(node)) return (node.computed && readsPage(node.key, of, locals, inside)) || readsPage(node.value, of, locals, inside);
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    if (key === 'typeAnnotation' || key === 'typeParameters') continue;
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
    for (const one of Array.isArray(child) ? child : [child]) if (one && readsPage(one, of, locals, inside)) return true;
  }
  return false;
}

const TIMERS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'setImmediate']);

/**
 * State that holds the number of a running timer. The number means nothing anywhere else, where it may even be the number
 * of someone else's timer, so it stays; the timer itself starts again when the code that sets it runs again.
 */
export function timersOf(of: Owner): Set<string> {
  const out = new Set<string>();
  const isTimer = (node: t.Node | null | undefined): boolean =>
    t.isCallExpression(node) &&
    ((t.isIdentifier(node.callee) && TIMERS.has(node.callee.name)) || (t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.object, { name: 'window' }) && t.isIdentifier(node.callee.property) && TIMERS.has(node.callee.property.name)));
  const scan = (root: t.Node): void => {
    t.traverseFast(root, (node) => {
      const write = asWrite(node);
      if (write && isTimer(write.value)) out.add(write.cell);
      if (t.isAssignmentExpression(node) && isTimer(node.right) && t.isMemberExpression(node.left) && t.isIdentifier(node.left.object) && t.isIdentifier(node.left.property, { name: 'current' })) out.add(node.left.object.name);
    });
  };
  for (const step of of.steps) {
    if (step.kind === 'function') scan(step.node);
    else if (step.kind === 'effect') scan(step.body);
    else if (step.kind === 'hook') scan(step.call);
    else if (step.kind === 'run') step.statements.forEach(scan);
  }
  return out;
}
