import * as t from '@babel/types';
import { asLatest, asWrite } from '../../../form/names.js';
import { freeNames } from '../../../form/rename.js';
import { inScope, unwrap } from '../../../form/scope.js';
import type { FormComponent, FormStep } from '../../../form/types.js';
import { walkCode, walkComponent } from '../../../form/walk.js';

type Fn = Extract<FormStep, { kind: 'function' }>;

/**
 * A function of a component is made once elsewhere, and in React again on every render. A child that has it in the
 * dependencies of an effect would run that effect each time: a toast's timer would start over whenever another toast comes.
 * So a function handed to a component is kept (`useCallback(fn, [])`) where it reads nothing that belongs to one render: it
 * then does the same whenever it was made. One that reads state or a prop would do something old, and stays as it is.
 */
export function steadyFunctions(c: FormComponent): void {
  const steps = new Map(c.steps.flatMap((s, i) => (s.kind === 'function' ? [[s.name, { step: s, at: i }] as const] : [])));
  const given = new Set<string>();
  const hand = (value: t.Expression | true): void => {
    const e = value === true ? null : unwrap(value);
    if (t.isIdentifier(e) && steps.has(e.name)) given.add(e.name);
  };
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'component') return;
      n.props.forEach((p) => hand(p.value));
      n.events.forEach((e) => hand(e.handler));
    },
  });
  const known = new Map<string, boolean>();
  const isSteady = (name: string): boolean => {
    const found = steps.get(name);
    if (!found) return false;
    if (known.has(name)) return known.get(name)!;
    known.set(name, true); // two functions that call each other are as steady as what else they read
    const { step, at } = found;
    // a kept function is a constant, which nothing above it can use
    const early = c.steps.slice(0, at).some((s) => mentions(s, name));
    const steady = step.deps === undefined ? !early && readsNothing(step, c, isSteady) : step.deps === 'mount' || step.deps.length === 0;
    known.set(name, steady);
    return steady;
  };
  const keep = (name: string): void => {
    const { step } = steps.get(name)!;
    if (step.deps !== undefined) return;
    step.deps = 'mount';
    for (const n of freeNames(step.node)) if (steps.has(n)) keep(n);
  };
  for (const name of given) if (isSteady(name)) keep(name);
}

/** Whether a function reads no value that belongs to one render. What it works out from the state it replaces is given to it. */
function readsNothing(step: Fn, c: FormComponent, isSteady: (name: string) => boolean): boolean {
  let nothing = true;
  walkCode(step.node, {
    name(n, place) {
      if (place.role === 'declare' || inScope(place.scope, n.name)) return;
      const kind = c.names.get(n.name);
      if (kind === undefined || kind === 'element' || kind === 'box') return;
      if (kind === 'function' && (n.name === step.name || isSteady(n.name))) return;
      if (kind === 'cell' && (asWrite(place.parent)?.cell === n.name && (place.parent as t.CallExpression).arguments[0] === n)) return;
      if (kind === 'cell' && asLatest(place.parent) === n.name) return;
      nothing = false;
    },
  });
  return nothing;
}

function mentions(value: unknown, name: string): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => mentions(v, name));
  const node = value as { type?: string; name?: string };
  if (node.type === 'Identifier' && node.name === name) return true;
  return Object.entries(value).some(([key, v]) => key !== 'loc' && key !== 'at' && mentions(v, name));
}
