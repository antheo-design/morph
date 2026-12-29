import { createContext, createElement, useContext, useInsertionEffect, useState, type ReactNode } from 'react';
import { begin, enter, hookScope, leave, scopeOf, stand, type Instance, type Scope } from './store.js';

/** What instrumented React code imports (instrument/react.ts writes the calls). */

const Around = createContext<Instance | null>(null);

export interface ReactScope extends Scope {
  /** Puts what the component shows inside its own place, so the components in it find it. */
  show: (view: ReactNode) => ReactNode;
}

export function component(name: string): ReactScope {
  const parent = useContext(Around);
  const [held] = useState(() => {
    const instance = enter(name, parent);
    return { instance, scope: { ...scopeOf(instance), show: (view: ReactNode) => createElement(Around.Provider, { value: instance }, view) } };
  });
  begin(held.instance);
  // the first effect of all, so that an instance stands before any code of the component could ask for a capsule
  useInsertionEffect(() => {
    stand(held.instance);
    return () => leave(held.instance);
  }, [held]);
  return held.scope;
}

/** A hook's cells: the same scope on every render, since its calls are counted anew each time. */
export const hook = hookScope;

interface Fiber {
  child: Fiber | null;
  sibling: Fiber | null;
  return: Fiber | null;
  type: unknown;
  memoizedProps: { value?: unknown } | null;
  stateNode: { current?: Fiber } | null;
}

/**
 * The instances in the order of the tree. React does not say where a component's nodes are, but the root it keeps on the
 * container leads to the tree itself. Where that is not found, the order in which they were made is used.
 */
export function treeOrder(container: Element): (a: Instance, b: Instance) => number {
  const key = Object.keys(container).find((k) => k.startsWith('__reactContainer$'));
  const root = key ? (container as unknown as Record<string, Fiber | undefined>)[key]?.stateNode?.current : undefined;
  const at = new Map<unknown, number>();
  for (let fiber: Fiber | null = root ?? null; fiber; ) {
    // in React 19 the context is its own provider; before, the provider is an object that names it
    if (fiber.type === Around || fiber.type === Around.Provider) at.set(fiber.memoizedProps?.value, at.size);
    if (fiber.child) {
      fiber = fiber.child;
      continue;
    }
    while (fiber && !fiber.sibling) fiber = fiber.return;
    fiber = fiber?.sibling ?? null;
  }
  return (a, b) => (at.has(a) && at.has(b) ? (at.get(a) as number) - (at.get(b) as number) : 0);
}

/** What `useState` gave, with the capsule told how to read and set it. */
export function held<T extends readonly [unknown, (next: never) => void]>(scope: Scope, cell: string, pair: T): T {
  const [value, set] = pair;
  // a function is a value to keep here, not an updater
  scope.cell(cell, () => value, (next) => (set as (updater: () => unknown) => void)(() => next));
  return pair;
}

/** What `useReducer` gave: only its own actions change it. */
export function reduced<T extends readonly unknown[]>(scope: Scope, cell: string, pair: T): T {
  scope.cell(cell, () => pair[0]);
  return pair;
}

export function box<T extends { current: unknown }>(scope: Scope, cell: string, ref: T): T {
  scope.cell(cell, () => ref.current, (value) => void (ref.current = value));
  return ref;
}

/** The first value as `useState` takes it: worked out when it is a function. */
export const start = (value: unknown): unknown => (typeof value === 'function' ? (value as () => unknown)() : value);

/** Whether React holds a field's value: it was given one, so its text comes with the state. */
export function controlled(field: Element): boolean {
  const key = Object.keys(field).find((k) => k.startsWith('__reactProps$'));
  const props = key ? (field as unknown as Record<string, Record<string, unknown>>)[key] : undefined;
  return props !== undefined && ((props.value !== undefined && props.value !== null) || (props.checked !== undefined && props.checked !== null));
}
