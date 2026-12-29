import type { SvelteCore } from './core.js';

/**
 * Radix's Popover.Anchor for bits-ui's Popover, which has no such part and takes the element a content is placed by as
 * the content's `customAnchor`. `Scope` goes around the popover's root and holds the anchor, `Anchor` is Radix's div,
 * which says it is the anchor while it is in the page (the last one that came, as in Radix), and `Consumer` goes around
 * the content and hands it the element: null, and so the trigger, while there is none.
 */
export const popoverAnchorCore: SvelteCore = {
  ns: 'PopoverAnchor',
  parts: ['Scope', 'Anchor', 'Consumer'],
  files: {
    'context.ts': `import { getContext, setContext } from 'svelte';

export interface AnchorScope {
  current(): HTMLElement | null;
  set(element: HTMLElement | null): void;
}

const KEY = Symbol('radix-popover-anchor');

export function provideAnchor(scope: AnchorScope): void {
  setContext(KEY, scope);
}

/** The anchor's place of the popover a part is in, asked while the part starts. */
export function useAnchor(): AnchorScope | undefined {
  return getContext<AnchorScope | undefined>(KEY);
}
`,
    'types.ts': `import type { Snippet } from 'svelte';
import type { HTMLAttributes } from 'svelte/elements';

export type ScopeProps = { children?: Snippet };
export type AnchorProps = HTMLAttributes<HTMLDivElement> & { ref?: HTMLDivElement | null };
export type ConsumerProps = { children?: Snippet<[{ anchor: HTMLElement | null }]> };
`,
    'Scope.svelte': `<script lang="ts">
  import { provideAnchor } from './context.js';
  import type { ScopeProps } from './types.js';

  let { children }: ScopeProps = $props();
  let anchor = $state.raw<HTMLElement | null>(null);
  provideAnchor({ current: () => anchor, set: (element) => (anchor = element) });
</script>

{@render children?.()}
`,
    'Anchor.svelte': `<script lang="ts">
  import { useAnchor } from './context.js';
  import type { AnchorProps } from './types.js';

  let { ref = $bindable(null), children, ...props }: AnchorProps = $props();
  const scope = useAnchor();
  $effect(() => {
    const element = ref;
    if (!scope || !element) return;
    scope.set(element);
    return () => {
      if (scope.current() === element) scope.set(null);
    };
  });
</script>

<div bind:this={ref} {...props}>{@render children?.()}</div>
`,
    'Consumer.svelte': `<script lang="ts">
  import { useAnchor } from './context.js';
  import type { ConsumerProps } from './types.js';

  let { children }: ConsumerProps = $props();
  const scope = useAnchor();
</script>

{@render children?.({ anchor: scope?.current() ?? null })}
`,
    'index.ts': `export { default as Scope } from './Scope.svelte';
export { default as Anchor } from './Anchor.svelte';
export { default as Consumer } from './Consumer.svelte';
export type { ScopeProps, AnchorProps, ConsumerProps } from './types.js';
`,
  },
};
