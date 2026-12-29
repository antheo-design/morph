import { createRawSnippet, getContext, onDestroy, setContext, type Snippet } from 'svelte';
import { enter, hookScope, leave, scopeOf, stand, type Instance, type Scope } from './store.js';

/** What instrumented Svelte code imports (instrument/svelte.ts writes the calls). */

const AROUND = Symbol('capsule');

export interface SvelteScope extends Scope {
  /** Stands first in the component's markup as a comment, which no style and no script can see, and tells where it is. */
  mark: Snippet;
}

export function component(name: string): SvelteScope {
  const instance = enter(name, getContext<Instance | undefined>(AROUND) ?? null);
  setContext(AROUND, instance);
  let mark: Node | null = null;
  instance.node = () => mark;
  stand(instance);
  onDestroy(() => leave(instance));
  return { ...scopeOf(instance), mark: createRawSnippet(() => ({ render: () => '<!---->', setup: (node) => void (mark = node) })) };
}

export const hook = hookScope;
