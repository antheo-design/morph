import { bitsPart, LAYER_EVENTS, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');

/**
 * Radix Popover → bits-ui Popover. `modal` is not mapped (bits-ui's popover has no modal mode). Title and
 * Description have no bits-ui part. Neither has Anchor: morph writes it (cores/popover-anchor), and the content is given
 * its element as bits-ui's `customAnchor` (see emit: anchored). Radix's
 * `--radix-popover-*` custom properties a class reads are bits-ui's `--bits-floating-*` (see index: cssVariable).
 */
export const popover: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Popover.Root', { element: false, props: open.props, events: open.events }),
  Trigger: bitsPart('Popover.Trigger'),
  Portal: portal('Popover'),
  Content: bitsPart('Popover.Content', { props: { forceMount: 'forceMount', ...POPPER_PROPS }, events: LAYER_EVENTS }),
  Close: bitsPart('Popover.Close'),
  Anchor: { from: 'morph', ns: 'PopoverAnchor', name: 'PopoverAnchor.Anchor', props: {}, events: {}, element: true, core: true },
  Arrow: bitsPart('Popover.Arrow'),
};
