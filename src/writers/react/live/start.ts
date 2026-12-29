import * as t from '@babel/types';
import { neutral } from '../../../form/calls.js';
import { freeNames } from '../../../form/rename.js';
import type { FormComponent, FormHook, FormStep } from '../../../form/types.js';
import type { Hooks } from './hooks.js';
import { isPure } from './pure.js';

type Run = Extract<FormStep, { kind: 'run' }>;

/**
 * Setup code runs once, when the component is made, before anything else of it: among its effects that is the first place.
 * Code that only stops a component which cannot work (`if (!sidebar) throw …`) has to do so before the next line needs what
 * is missing, and stands in the component itself.
 */
export function startOnce(of: FormComponent | FormHook, hooks: Hooks): void {
  of.steps = of.steps.map((s): FormStep => {
    if (s.kind !== 'run') return s;
    const guards = s.statements.map((x) => guard(x, of, hooks));
    if (guards.every((x) => x !== null)) return { kind: 'effect', when: 'render', deps: 'every', body: t.blockStatement(guards), at: s.at };
    return { kind: 'effect', when: 'before-update', deps: 'mount', body: t.blockStatement(s.statements), at: s.at };
  });
}

/** `if (…) throw …`, asked of the values of the first render. What a context gave is the same in all of them. */
function guard(s: Run['statements'][number], of: FormComponent | FormHook, hooks: Hooks): t.IfStatement | null {
  if (!t.isIfStatement(s) || s.alternate) return null;
  const only = t.isBlockStatement(s.consequent) && s.consequent.body.length === 1 ? s.consequent.body[0] : s.consequent;
  if (!t.isThrowStatement(only) || !isPure(s.test, () => false)) return null;
  const fixed = [...freeNames(s.test)].every((n) => !of.names.has(n) || hooks.isContext(n, of.steps));
  return fixed ? s : { ...s, test: neutral('initial', s.test) };
}
