import type { SvelteCore } from './core.js';

/**
 * Radix Direction (`@radix-ui/react-direction`, read from its installed source) as Svelte 5: `Provider` renders no
 * element and gives its `dir` to the parts below it through Svelte's context, without touching the page's direction;
 * `useDirection()` (called while a component starts) reads it as Radix's hook does: the part's own `dir`, else the
 * nearest provider's, else `ltr`. `Consumer` is how morph hands that direction to a bits-ui part that writes it as its
 * root's `dir` attribute (bits-ui's keys follow the root's computed direction): it renders its children snippet with
 * the direction, read where it is rendered, inside the provider.
 */
export const directionCore: SvelteCore = {
  ns: 'Direction',
  parts: ['Provider', 'Consumer'],
  files: {
    'context.ts': `import { getContext, setContext } from 'svelte';

export type Direction = 'ltr' | 'rtl';

const KEY = Symbol('radix-direction');

/** A provider's direction, read each time (its dir may change). */
export function setDirection(read: () => Direction | undefined): void {
  setContext(KEY, read);
}

/** Radix's useDirection, called while a component starts: the part's own dir, else the provider's, else ltr. */
export function useDirection(): (local?: Direction) => Direction {
  const read = getContext<(() => Direction | undefined) | undefined>(KEY);
  return (local) => local || read?.() || 'ltr';
}
`,
    'types.ts': `import type { Snippet } from 'svelte';
import type { Direction } from './context.js';

// (Radix types dir as required; given none, its provider gives undefined and its parts fall back to ltr, as here)
export type ProviderProps = { dir?: Direction; children?: Snippet };
export type DirectionProviderProps = ProviderProps;
export type ConsumerProps = { dir?: Direction; children?: Snippet<[{ dir: Direction }]> };
`,
    'Provider.svelte': `<script lang="ts">
  import { setDirection } from './context.js';
  import type { ProviderProps } from './types.js';

  let { dir, children }: ProviderProps = $props();
  setDirection(() => dir);
</script>

{@render children?.()}
`,
    'Consumer.svelte': `<script lang="ts">
  import { useDirection } from './context.js';
  import type { ConsumerProps } from './types.js';

  let { dir, children }: ConsumerProps = $props();
  const read = useDirection();
</script>

{@render children?.({ dir: read(dir) })}
`,
    'index.ts': `export { default as Provider, default as DirectionProvider } from './Provider.svelte';
export { default as Consumer } from './Consumer.svelte';
export { useDirection, type Direction } from './context.js';
export type { ProviderProps, DirectionProviderProps, ConsumerProps } from './types.js';
`,
  },
};
