import { bitsPart, LAYER_EVENTS, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');

/**
 * Radix Popover → bits-ui Popover. `modal` is not mapped (bits-ui's popover has no modal mode). Anchor, Title and
 * Description have no bits-ui part (bits-ui anchors a content with its `customAnchor` prop). Radix's
 * `--radix-popover-*` custom properties a class reads are bits-ui's `--bits-floating-*` (see index: cssVariable).
 */
export const popover: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Popover.Root', { element: false, props: open.props, events: open.events }),
  Trigger: bitsPart('Popover.Trigger'),
  Portal: portal('Popover'),
  Content: bitsPart('Popover.Content', { props: { forceMount: 'forceMount', ...POPPER_PROPS }, events: LAYER_EVENTS }),
  Close: bitsPart('Popover.Close'),
  Arrow: bitsPart('Popover.Arrow'),
};
