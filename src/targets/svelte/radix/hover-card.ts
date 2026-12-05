import { bitsPart, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');

/** bits-ui's LinkPreview content takes Radix's Popper placement props but not updatePositionStrategy */
const PLACEMENT = Object.fromEntries(Object.entries(POPPER_PROPS).filter(([key]) => key !== 'updatePositionStrategy'));

/**
 * Radix HoverCard → bits-ui LinkPreview, bits-ui's hover card (both open after 700 ms and close after 300 ms by
 * default; both triggers render an `<a>`). The content takes Radix's escape and outside-press callbacks under bits-ui's
 * names; Radix's `--radix-hover-card-*` custom properties are bits-ui's `--bits-floating-*` (see index: cssVariable).
 */
export const hoverCard: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('LinkPreview.Root', { element: false, props: { ...open.props, openDelay: 'openDelay', closeDelay: 'closeDelay' }, events: open.events }),
  Trigger: bitsPart('LinkPreview.Trigger', {
    differs: 'bits-ui gives the trigger role="button" with aria-haspopup and aria-expanded, so assistive technology announces the link as a button, where Radix leaves it a link',
  }),
  Portal: portal('LinkPreview'),
  Content: bitsPart('LinkPreview.Content', {
    props: { forceMount: 'forceMount', ...PLACEMENT },
    events: { onEscapeKeyDown: 'onEscapeKeydown', onPointerDownOutside: 'onInteractOutside', onFocusOutside: 'onFocusOutside' },
  }),
  // Radix's own svg inside bits-ui's positioned span, as for Tooltip and Popover
  Arrow: { ...bitsPart('LinkPreview.Arrow'), radixArrow: true },
};
