import type { SvelteCore } from './core.js';

/**
 * Radix Collapsible (`@radix-ui/react-collapsible`, read from its installed source) as Svelte 5 components written into
 * the output: Root `<div data-state data-disabled>` holding the state (Radix's useControllableState: `open` given is
 * controlled, the parent's value shown until it changes it; unset, `defaultOpen` read once), Trigger `<button
 * type="button" aria-controls aria-expanded data-state data-disabled disabled>` whose click (after the caller's own,
 * unless it prevented the default) toggles, and Content `<div data-state data-disabled id hidden>`. Radix renders the
 * Content's element always (its Presence takes a render function, so it forces the mount) and its children only while
 * open or while its exit animation runs; closed, the element is `hidden` and empty, as here. The Content's size is
 * measured into `--radix-collapsible-content-height` / `-width` with its animation held off, as Radix measures it.
 */
export const collapsibleCore: SvelteCore = {
  ns: 'Collapsible',
  parts: ['Root', 'Trigger', 'Content'],
  presence: true,
  cssVariables: ['--radix-collapsible-content-height', '--radix-collapsible-content-width'],
  files: {
    'context.ts': `import { createContext } from 'svelte';

/** What a Collapsible's Root gives its Trigger and Content. */
export interface CollapsibleContext {
  readonly open: boolean;
  readonly disabled: boolean | undefined;
  readonly contentId: string;
  toggle(): void;
}

export const [getCollapsible, setCollapsible] = createContext<CollapsibleContext>();
`,
    'types.ts': `import type { Snippet } from 'svelte';
import type { HTMLAttributes, HTMLButtonAttributes } from 'svelte/elements';

/** Radix's \`asChild\`: the one element given, which spreads the part's props. */
export type ChildSnippet = Snippet<[{ props: Record<string, unknown> }]>;

export type RootProps = HTMLAttributes<HTMLDivElement> & {
  open?: boolean;
  defaultOpen?: boolean;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  child?: ChildSnippet;
  ref?: HTMLDivElement | null;
};

export type TriggerProps = HTMLButtonAttributes & {
  child?: ChildSnippet;
  ref?: HTMLButtonElement | null;
};

export type ContentProps = HTMLAttributes<HTMLDivElement> & {
  forceMount?: boolean;
  child?: ChildSnippet;
  ref?: HTMLDivElement | null;
};
`,
    'Root.svelte': `<script lang="ts">
  import { untrack } from 'svelte';
  import { setCollapsible } from './context.js';
  import type { RootProps } from './types.js';

  let { open: openProp, defaultOpen, disabled, onOpenChange, child, children, ref = $bindable(null), ...rest }: RootProps = $props();
  // Radix's useControllableState: the default is read once; a given open is the parent's
  let own = $state(untrack(() => defaultOpen ?? false));
  const open = $derived(openProp !== undefined ? openProp : own);
  const uid = $props.id();
  const contentId = 'radix-' + uid;
  setCollapsible({
    get open() {
      return open;
    },
    get disabled() {
      return disabled;
    },
    contentId,
    toggle() {
      const next = !open;
      if (openProp !== undefined) {
        if (next !== openProp) onOpenChange?.(next);
        return;
      }
      own = next;
      onOpenChange?.(next);
    },
  });
  const attrs = $derived({ 'data-state': open ? 'open' : 'closed', 'data-disabled': disabled ? '' : undefined, ...rest });
</script>

{#if child}
  {@render child({ props: attrs })}
{:else}
  <div bind:this={ref} {...attrs}>{@render children?.()}</div>
{/if}
`,
    'Trigger.svelte': `<script lang="ts">
  import { getCollapsible } from './context.js';
  import type { TriggerProps } from './types.js';

  let { child, children, ref = $bindable(null), onclick, ...rest }: TriggerProps = $props();
  const collapsible = getCollapsible();
  const attrs = $derived({
    type: 'button' as const,
    'aria-controls': collapsible.open ? collapsible.contentId : undefined,
    'aria-expanded': collapsible.open || false,
    'data-state': collapsible.open ? 'open' : 'closed',
    'data-disabled': collapsible.disabled ? '' : undefined,
    disabled: collapsible.disabled,
    ...rest,
    // the caller's handler first; Radix's toggle unless it prevented the default
    onclick: (event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }) => {
      onclick?.(event);
      if (!event.defaultPrevented) collapsible.toggle();
    },
  });
</script>

{#if child}
  {@render child({ props: attrs })}
{:else}
  <button bind:this={ref} {...attrs}>{@render children?.()}</button>
{/if}
`,
    'Content.svelte': `<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { RadixPresence } from '../presence.js';
  import { getCollapsible } from './context.js';
  import type { ContentProps } from './types.js';

  let { forceMount = false, child, children, ref = $bindable(null), style, ...rest }: ContentProps = $props();
  const collapsible = getCollapsible();
  // Radix's Presence (present: forceMount or open), and the content's own copy of it, set once the size is measured
  let shown: boolean = $state(untrack(() => forceMount || collapsible.open));
  const presence: RadixPresence = new RadixPresence(
    untrack(() => shown),
    (next: boolean) => {
      shown = next;
    },
  );
  let isPresent: boolean = $state(untrack(() => shown));
  const isOpen: boolean = $derived(collapsible.open || isPresent);
  let height = $state(0);
  let width = $state(0);
  // an open content mounts without its animation (Radix lets animations run from the next frame on)
  let mountAnimationPrevented: boolean = untrack(() => isOpen);
  let original: { transitionDuration: string; animationName: string } | undefined;
  let frame = 0;
  onMount(() => {
    frame = requestAnimationFrame(() => (mountAnimationPrevented = false));
  });
  onDestroy(() => {
    cancelAnimationFrame(frame);
    presence.destroy();
  });
  $effect(() => {
    presence.attach(ref);
  });
  $effect(() => {
    presence.update(forceMount || collapsible.open);
  });
  $effect(() => {
    const present = shown;
    void collapsible.open;
    untrack(() => {
      const node = ref;
      if (!node) return;
      original = original ?? { transitionDuration: node.style.transitionDuration, animationName: node.style.animationName };
      node.style.transitionDuration = '0s';
      node.style.animationName = 'none';
      const rect = node.getBoundingClientRect();
      if (!mountAnimationPrevented) {
        node.style.transitionDuration = original.transitionDuration;
        node.style.animationName = original.animationName;
      }
      // Radix shows the measured size from its next render, which a change of what is shown makes
      if (isPresent !== present) {
        height = rect.height;
        width = rect.width;
        isPresent = present;
      }
    });
  });
  const attrs = $derived({
    'data-state': collapsible.open ? 'open' : 'closed',
    'data-disabled': collapsible.disabled ? '' : undefined,
    id: collapsible.contentId,
    hidden: !isOpen,
    ...rest,
  });
  const sizeStyle = $derived(
    [height ? '--radix-collapsible-content-height: ' + height + 'px' : '', width ? '--radix-collapsible-content-width: ' + width + 'px' : '', style ?? '']
      .filter(Boolean)
      .join('; '),
  );
</script>

{#if child}
  {@render child({ props: { ...attrs, style: sizeStyle || undefined } })}
{:else}
  <div
    bind:this={ref}
    {...attrs}
    {style}
    style:--radix-collapsible-content-height={height ? height + 'px' : undefined}
    style:--radix-collapsible-content-width={width ? width + 'px' : undefined}
  >
    {#if isOpen}{@render children?.()}{/if}
  </div>
{/if}
`,
    'index.ts': `export { default as Root } from './Root.svelte';
export { default as Trigger } from './Trigger.svelte';
export { default as Content } from './Content.svelte';
export type { RootProps, TriggerProps, ContentProps } from './types.js';
`,
  },
};
