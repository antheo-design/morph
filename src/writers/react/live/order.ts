import * as t from '@babel/types';
import type { FormComponent, FormHook, FormStep } from '../../../form/types.js';
import { walkCode } from '../../../form/walk.js';
import type { Facts } from './facts.js';
import type { Asked } from './remedy.js';

type Effect = Extract<FormStep, { kind: 'effect' }>;

/** Vue runs its plain watchers before the page changes and the others after, wherever they are written. */
export function inOrder(of: FormComponent | FormHook): void {
  const isEarly = (s: FormStep): boolean => s.kind === 'effect' && s.when === 'before-update';
  const last = of.steps.findLastIndex(isEarly);
  const late = of.steps.filter((s, i) => i < last && s.kind === 'effect' && s.when === 'before-paint');
  const at = of.steps[last];
  const steps = of.steps.filter((s) => !late.includes(s));
  if (at) steps.splice(steps.indexOf(at) + 1, 0, ...late);
  of.steps = steps.map((s) => (s.kind === 'effect' && s.when === 'before-update' ? { ...s, when: 'before-paint' } : s));
}

/**
 * The other frameworks undo an effect right before they run it again; React undoes all that will run again and then runs them.
 * That shows where the undoing of one and the running of an earlier one touch the same thing for the same change.
 */
export function cleanupOrder(of: FormComponent | FormHook, facts: Facts, asked: Asked): void {
  const all = of.steps.filter((s): s is Effect => s.kind === 'effect');
  all.forEach((s, i) => {
    const undo = cleanupOf(s);
    if (!undo) return;
    const touched = touchedBy(undo, facts);
    for (const before of all.slice(0, i)) {
      if (before.when !== s.when || !together(before, s, facts)) continue;
      const shared = [...touchedBy(before.body, facts)].filter((n) => touched.has(n));
      if (!shared.length) continue;
      asked.note('react-cleanup-order', `An effect above uses ${shared.join(' and ')} too, for the same change. The source undoes this effect after that one has run, React before.`, s.at);
      return;
    }
  });
}

/** What an effect gives back to undo it. */
function cleanupOf(s: Effect): t.Node | null {
  let found: t.Node | null = null;
  walkCode(s.body, {
    enter(n) {
      if (t.isReturnStatement(n) && n.argument && !t.isIdentifier(n.argument, { name: 'undefined' })) found = n.argument;
      return t.isFunction(n) ? false : undefined;
    },
  });
  return found;
}

/** Whether one change can run both again. */
function together(a: Effect, b: Effect, facts: Facts): boolean {
  const follows = (s: Effect): string[] | null => {
    if (s.deps === 'mount') return [];
    return Array.isArray(s.deps) ? s.deps.flatMap((d) => facts.readBy(d)).flatMap((n) => [...facts.sources(n)]) : null;
  };
  const [first, second] = [follows(a), follows(b)];
  if (first?.length === 0 || second?.length === 0) return false;
  return !first || !second || first.some((n) => second.includes(n));
}

/** What code can change, or have somebody else change: boxes, elements, and what it calls that comes from outside. */
function touchedBy(code: t.Node, facts: Facts, seen = new Set<string>()): Set<string> {
  const out = new Set<string>();
  walkCode(code, {
    name(n, place) {
      const kind = facts.kind(n.name);
      const called = (t.isCallExpression(place.parent) || t.isOptionalCallExpression(place.parent)) && place.parent.callee === n;
      if (kind === 'box' || kind === 'element' || (kind === 'prop' && called)) out.add(n.name);
      const fn = kind === 'function' && !seen.has(n.name) ? facts.functions.get(n.name) : undefined;
      if (fn) {
        seen.add(n.name);
        touchedBy(fn.node, facts, seen).forEach((x) => out.add(x));
      }
    },
  });
  return out;
}
