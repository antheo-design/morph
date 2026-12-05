import { bitsPart, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');

/**
 * Radix Tooltip → bits-ui Tooltip. Both need a Provider above a Root. The content takes Radix's escape and outside-press
 * callbacks under bits-ui's names; Radix's `--radix-tooltip-*` custom properties are bits-ui's (see index: cssVariable).
 */
export const tooltip: Readonly<Record<string, BitsPartMap>> = {
  Provider: bitsPart('Tooltip.Provider', { element: false, props: { delayDuration: 'delayDuration', skipDelayDuration: 'skipDelayDuration', disableHoverableContent: 'disableHoverableContent' } }),
  Root: bitsPart('Tooltip.Root', {
    element: false,
    props: { ...open.props, delayDuration: 'delayDuration', disableHoverableContent: 'disableHoverableContent' },
    events: open.events,
    differs: 'with a delay of 0, bits-ui opens at once and its trigger and content say data-state="instant-open", where Radix opens a task later and says "delayed-open"',
  }),
  Trigger: bitsPart('Tooltip.Trigger'),
  Portal: portal('Tooltip'),
  Content: bitsPart('Tooltip.Content', {
    props: { forceMount: 'forceMount', ...POPPER_PROPS },
    events: { onEscapeKeyDown: 'onEscapeKeydown', onPointerDownOutside: 'onInteractOutside' },
    differs: 'bits-ui puts data-state on a content div that has no role="tooltip", where Radix\'s content has both',
  }),
  // Radix's own svg inside bits-ui's positioned span, which bits-ui measures for the offset as Radix measures its span
  Arrow: { ...bitsPart('Tooltip.Arrow'), radixArrow: true },
};
