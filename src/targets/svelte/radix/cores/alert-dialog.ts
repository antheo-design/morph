import type { SvelteCore } from './core.js';

/**
 * Radix AlertDialog (`@radix-ui/react-alert-dialog` over `@radix-ui/react-dialog`, with its FocusScope,
 * DismissableLayer, FocusGuards, Presence and Portal, each read from its installed source) as Svelte 5, over the
 * framework-free modal-layer.ts and presence.ts. Root renders no element and holds `open` (Radix's
 * useControllableState); Trigger `<button type="button" aria-haspopup="dialog" aria-expanded aria-controls data-state>`
 * toggles; Portal renders no element and moves each part it holds into `document.body` (or its container); Overlay
 * `<div data-state style="pointer-events: auto">` and Content `<div tabindex="-1" role="alertdialog" id
 * aria-labelledby aria-describedby data-state>` are mounted while open and while their exit animation runs (Presence).
 * While the content is mounted: focus moves to its Cancel (Radix's AlertDialog prevents the FocusScope's own first
 * focus and focuses Cancel), Tab and Shift+Tab loop inside it and focus that leaves it is brought back, Escape closes
 * it, a press outside does nothing (an alert dialog), the body's other children are aria-hidden, the body takes no
 * pointer events while open and Radix's two focus guards sit at the body's edges; when it unmounts, focus returns to
 * the Trigger on the next task, as Radix's does. Title `<h2 id>` and Description `<p id>` name the content. Action and
 * Cancel are `<button type="button">`s that close it after the caller's own click handler.
 */
export const alertDialogCore: SvelteCore = {
  ns: 'AlertDialog',
  parts: ['Root', 'Trigger', 'Portal', 'Overlay', 'Content', 'Title', 'Description', 'Action', 'Cancel'],
  presence: true,
  slot: true,
  logic: 'modal-layer',
  files: {
    'context.ts': `import { getContext, setContext } from 'svelte';

/** What an AlertDialog's Root gives its parts. */
export interface AlertDialogContext {
  readonly open: boolean;
  setOpen(open: boolean): void;
  readonly contentId: string;
  readonly titleId: string;
  readonly descriptionId: string;
  readonly titleCount: number;
  readonly descriptionCount: number;
  countTitle(by: number): void;
  countDescription(by: number): void;
  trigger: HTMLElement | null;
}

/** What a Portal gives the parts it holds. */
export interface AlertDialogPortalContext {
  readonly container: Element | DocumentFragment | null | undefined;
  readonly forceMount: boolean | undefined;
}

/** What the Content gives its Cancel. */
export interface AlertDialogContentContext {
  cancel: HTMLElement | null;
}

const ROOT = Symbol('radix-alert-dialog');
const PORTAL = Symbol('radix-alert-dialog-portal');
const CONTENT = Symbol('radix-alert-dialog-content');

export function setAlertDialog(context: AlertDialogContext): void {
  setContext(ROOT, context);
}

export function getAlertDialog(): AlertDialogContext {
  const context = getContext<AlertDialogContext | undefined>(ROOT);
  if (!context) throw new Error('An AlertDialog part must be inside its AlertDialog Root.');
  return context;
}

export function setAlertDialogPortal(context: AlertDialogPortalContext): void {
  setContext(PORTAL, context);
}

export function getAlertDialogPortal(): AlertDialogPortalContext | undefined {
  return getContext<AlertDialogPortalContext | undefined>(PORTAL);
}

export function setAlertDialogContent(context: AlertDialogContentContext): void {
  setContext(CONTENT, context);
}

export function getAlertDialogContent(): AlertDialogContentContext | undefined {
  return getContext<AlertDialogContentContext | undefined>(CONTENT);
}

/** Moves a part into its Portal's container while it is mounted (in place when it is not in a Portal). */
export function portalled(portal: AlertDialogPortalContext | undefined, node: Element): () => void {
  if (!portal) return () => {};
  const target = portal.container ?? document.body;
  target.appendChild(node);
  return () => node.remove();
}
`,
    'types.ts': `import type { Snippet } from 'svelte';
import type { HTMLAttributes, HTMLButtonAttributes } from 'svelte/elements';

/** Radix's \`asChild\`: the one element given, which spreads the part's props. */
export type ChildSnippet = Snippet<[{ props: Record<string, unknown> }]>;

export type RootProps = { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; children?: Snippet };
export type TriggerProps = HTMLButtonAttributes & { slotProps?: Record<string, unknown>; child?: ChildSnippet; ref?: HTMLButtonElement | null };
export type PortalProps = { forceMount?: true; container?: Element | DocumentFragment | null; children?: Snippet };
export type OverlayProps = HTMLAttributes<HTMLDivElement> & { forceMount?: true; ref?: HTMLDivElement | null };
export type ContentProps = HTMLAttributes<HTMLDivElement> & {
  forceMount?: true;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  ref?: HTMLDivElement | null;
};
export type TitleProps = HTMLAttributes<HTMLHeadingElement> & { slotProps?: Record<string, unknown>; child?: ChildSnippet; ref?: HTMLHeadingElement | null };
export type DescriptionProps = HTMLAttributes<HTMLParagraphElement> & { slotProps?: Record<string, unknown>; child?: ChildSnippet; ref?: HTMLParagraphElement | null };
export type ActionProps = HTMLButtonAttributes & { slotProps?: Record<string, unknown>; child?: ChildSnippet; ref?: HTMLButtonElement | null };
export type CancelProps = HTMLButtonAttributes & { slotProps?: Record<string, unknown>; child?: ChildSnippet; ref?: HTMLButtonElement | null };
`,
    'Root.svelte': `<script lang="ts">
  import { untrack } from 'svelte';
  import { setAlertDialog } from './context.js';
  import type { RootProps } from './types.js';

  let { open: openProp, defaultOpen, onOpenChange, children }: RootProps = $props();
  // Radix's useControllableState: the default is read once; a given open is the parent's
  let own = $state(untrack(() => defaultOpen ?? false));
  const open = $derived(openProp !== undefined ? openProp : own);
  let titleCount = $state(0);
  let descriptionCount = $state(0);
  const uid = $props.id();
  setAlertDialog({
    get open() {
      return open;
    },
    setOpen(next: boolean) {
      if (openProp !== undefined) {
        if (next !== openProp) onOpenChange?.(next);
        return;
      }
      if (next === own) return;
      own = next;
      onOpenChange?.(next);
    },
    contentId: 'radix-' + uid + '-content',
    titleId: 'radix-' + uid + '-title',
    descriptionId: 'radix-' + uid + '-description',
    get titleCount() {
      return titleCount;
    },
    get descriptionCount() {
      return descriptionCount;
    },
    countTitle(by: number) {
      titleCount += by;
    },
    countDescription(by: number) {
      descriptionCount += by;
    },
    trigger: null,
  });
</script>

{@render children?.()}
`,
    'Trigger.svelte': `<script lang="ts">
  import { mergeSlot } from '../slot.js';
  import { createAttachmentKey } from 'svelte/attachments';
  import { getAlertDialog } from './context.js';
  import type { TriggerProps } from './types.js';

  let { slotProps, child, children, ref = $bindable(null), onclick, ...rest }: TriggerProps = $props();
  const dialog = getAlertDialog();
  const attrs = $derived({
    type: 'button' as const,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': dialog.open,
    'aria-controls': dialog.open ? dialog.contentId : undefined,
    'data-state': dialog.open ? 'open' : 'closed',
    ...rest,
    onclick: (event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }) => {
      onclick?.(event);
      if (!event.defaultPrevented) dialog.setOpen(!dialog.open);
    },
    // the element focus returns to when the dialog closes
    [createAttachmentKey()]: (node: HTMLElement) => {
      dialog.trigger = node;
      return () => {
        if (dialog.trigger === node) dialog.trigger = null;
      };
    },
  });
  // (the props of the Slot this part is the child of, merged as Radix's Slot merges them)
  const merged = $derived(mergeSlot(slotProps, attrs));
</script>

{#if child}
  {@render child({ props: merged })}
{:else}
  <button bind:this={ref} {...merged}>{@render children?.()}</button>
{/if}
`,
    'Portal.svelte': `<script lang="ts">
  import { setAlertDialogPortal } from './context.js';
  import type { PortalProps } from './types.js';

  let { forceMount, container, children }: PortalProps = $props();
  setAlertDialogPortal({
    get container() {
      return container;
    },
    get forceMount() {
      return forceMount;
    },
  });
</script>

{@render children?.()}
`,
    'Overlay.svelte': `<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { RadixPresence } from '../presence.js';
  import { lockScroll } from '../modal-layer.js';
  import { getAlertDialog, getAlertDialogPortal, portalled } from './context.js';
  import type { OverlayProps } from './types.js';

  let { forceMount, children, ref = $bindable(null), style, ...rest }: OverlayProps = $props();
  const dialog = getAlertDialog();
  const portal = getAlertDialogPortal();
  const present = $derived(!!(forceMount ?? portal?.forceMount) || dialog.open);
  let shown: boolean = $state(untrack(() => present));
  const presence: RadixPresence = new RadixPresence(
    untrack(() => shown),
    (next: boolean) => {
      shown = next;
    },
  );
  $effect(() => {
    presence.update(present);
  });
  onDestroy(() => presence.destroy());
  const mount = (node: HTMLDivElement): (() => void) => {
    const unportal = portalled(portal, node);
    const unlock = lockScroll();
    presence.attach(node);
    return () => {
      presence.attach(null);
      unlock();
      unportal();
    };
  };
  const attrs = $derived({ 'data-state': dialog.open ? 'open' : 'closed', ...rest });
</script>

{#if shown}<div bind:this={ref} {...attrs} style:pointer-events="auto" {style} {@attach mount}>{@render children?.()}</div>{/if}
`,
    'Content.svelte': `<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { RadixPresence } from '../presence.js';
  import { RadixModalLayer } from '../modal-layer.js';
  import { getAlertDialog, getAlertDialogPortal, portalled, setAlertDialogContent } from './context.js';
  import type { ContentProps } from './types.js';

  let { forceMount, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown, 'aria-describedby': describedBy, onkeydown, children, ref = $bindable(null), style, ...rest }: ContentProps = $props();
  const dialog = getAlertDialog();
  const portal = getAlertDialogPortal();
  const content: { cancel: HTMLElement | null } = { cancel: null };
  setAlertDialogContent(content);
  const present = $derived(!!(forceMount ?? portal?.forceMount) || dialog.open);
  let shown: boolean = $state(untrack(() => present));
  const presence: RadixPresence = new RadixPresence(
    untrack(() => shown),
    (next: boolean) => {
      shown = next;
    },
  );
  $effect(() => {
    presence.update(present);
  });
  let layer: RadixModalLayer | null = $state(null);
  $effect(() => {
    const open = dialog.open;
    untrack(() => layer?.setTrapped(open));
  });
  onDestroy(() => presence.destroy());
  const mount = (node: HTMLDivElement): (() => void) => {
    const unportal = portalled(portal, node);
    presence.attach(node);
    const own = new RadixModalLayer({
      container: node,
      // Radix's AlertDialog: the caller's onOpenAutoFocus, then focus on Cancel in place of the first tabbable
      mountAutoFocus: (event) => {
        onOpenAutoFocus?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        content.cancel?.focus({ preventScroll: true });
      },
      // a modal dialog: the caller's onCloseAutoFocus, then focus back on the Trigger
      unmountAutoFocus: (event) => {
        onCloseAutoFocus?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        dialog.trigger?.focus();
      },
      escapeKeyDown: (event) => {
        onEscapeKeyDown?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        dialog.setOpen(false);
      },
    });
    layer = own;
    // (after the parts inside have mounted, as Radix's effects run after its children's)
    queueMicrotask(() => {
      if (layer === own) own.mount(untrack(() => dialog.open));
    });
    return () => {
      own.unmount();
      if (layer === own) layer = null;
      presence.attach(null);
      unportal();
    };
  };
  const describedby = $derived(dialog.descriptionCount > 0 ? [...new Set([...(describedBy ?? '').trim().split(/\\s+/).filter(Boolean), dialog.descriptionId])].join(' ') : describedBy);
  const attrs = $derived({
    tabindex: -1,
    role: 'alertdialog',
    id: dialog.contentId,
    'aria-labelledby': dialog.titleCount > 0 ? dialog.titleId : undefined,
    'aria-describedby': describedby,
    'data-state': dialog.open ? 'open' : 'closed',
    ...rest,
    onkeydown: (event: KeyboardEvent & { currentTarget: EventTarget & HTMLDivElement }) => {
      onkeydown?.(event);
      layer?.keydown(event);
    },
  });
</script>

{#if shown}<div bind:this={ref} {...attrs} {style} style:pointer-events={layer?.disablesOutside && dialog.open ? 'auto' : undefined} {@attach mount}>{@render children?.()}</div>{/if}
`,
    'Title.svelte': `<script lang="ts">
  import { mergeSlot } from '../slot.js';
  import { onMount } from 'svelte';
  import { getAlertDialog } from './context.js';
  import type { TitleProps } from './types.js';

  let { slotProps, child, children, ref = $bindable(null), ...rest }: TitleProps = $props();
  const dialog = getAlertDialog();
  onMount(() => {
    dialog.countTitle(1);
    return () => dialog.countTitle(-1);
  });
  const attrs = $derived({ id: dialog.titleId, ...rest });
  // (the props of the Slot this part is the child of, merged as Radix's Slot merges them)
  const merged = $derived(mergeSlot(slotProps, attrs));
</script>

{#if child}
  {@render child({ props: merged })}
{:else}
  <h2 bind:this={ref} {...merged}>{@render children?.()}</h2>
{/if}
`,
    'Description.svelte': `<script lang="ts">
  import { mergeSlot } from '../slot.js';
  import { onMount } from 'svelte';
  import { getAlertDialog } from './context.js';
  import type { DescriptionProps } from './types.js';

  let { slotProps, child, children, ref = $bindable(null), ...rest }: DescriptionProps = $props();
  const dialog = getAlertDialog();
  onMount(() => {
    dialog.countDescription(1);
    return () => dialog.countDescription(-1);
  });
  const attrs = $derived({ id: dialog.descriptionId, ...rest });
  // (the props of the Slot this part is the child of, merged as Radix's Slot merges them)
  const merged = $derived(mergeSlot(slotProps, attrs));
</script>

{#if child}
  {@render child({ props: merged })}
{:else}
  <p bind:this={ref} {...merged}>{@render children?.()}</p>
{/if}
`,
    'Action.svelte': `<script lang="ts">
  import { mergeSlot } from '../slot.js';
  import { getAlertDialog } from './context.js';
  import type { ActionProps } from './types.js';

  let { slotProps, child, children, ref = $bindable(null), onclick, ...rest }: ActionProps = $props();
  const dialog = getAlertDialog();
  const attrs = $derived({
    type: 'button' as const,
    ...rest,
    onclick: (event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }) => {
      onclick?.(event);
      if (!event.defaultPrevented) dialog.setOpen(false);
    },
  });
  // (the props of the Slot this part is the child of, merged as Radix's Slot merges them)
  const merged = $derived(mergeSlot(slotProps, attrs));
</script>

{#if child}
  {@render child({ props: merged })}
{:else}
  <button bind:this={ref} {...merged}>{@render children?.()}</button>
{/if}
`,
    'Cancel.svelte': `<script lang="ts">
  import { mergeSlot } from '../slot.js';
  import { createAttachmentKey } from 'svelte/attachments';
  import { getAlertDialog, getAlertDialogContent } from './context.js';
  import type { CancelProps } from './types.js';

  let { slotProps, child, children, ref = $bindable(null), onclick, ...rest }: CancelProps = $props();
  const dialog = getAlertDialog();
  const content = getAlertDialogContent();
  const attrs = $derived({
    type: 'button' as const,
    ...rest,
    onclick: (event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }) => {
      onclick?.(event);
      if (!event.defaultPrevented) dialog.setOpen(false);
    },
    // the element the opened content focuses first
    [createAttachmentKey()]: (node: HTMLElement) => {
      if (content) content.cancel = node;
      return () => {
        if (content && content.cancel === node) content.cancel = null;
      };
    },
  });
  // (the props of the Slot this part is the child of, merged as Radix's Slot merges them)
  const merged = $derived(mergeSlot(slotProps, attrs));
</script>

{#if child}
  {@render child({ props: merged })}
{:else}
  <button bind:this={ref} {...merged}>{@render children?.()}</button>
{/if}
`,
    'index.ts': `export { default as Root } from './Root.svelte';
export { default as Trigger } from './Trigger.svelte';
export { default as Portal } from './Portal.svelte';
export { default as Overlay } from './Overlay.svelte';
export { default as Content } from './Content.svelte';
export { default as Title } from './Title.svelte';
export { default as Description } from './Description.svelte';
export { default as Action } from './Action.svelte';
export { default as Cancel } from './Cancel.svelte';
export type { RootProps, TriggerProps, PortalProps, OverlayProps, ContentProps, TitleProps, DescriptionProps, ActionProps, CancelProps } from './types.js';
`,
  },
};
