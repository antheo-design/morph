import { bitsPart, LAYER_EVENTS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');

/** Close, Title and Description: bits-ui marks them with the dialog's state, Radix does not */
const OPEN_STATE = 'bits-ui sets data-state="open" on this part while the dialog is open, where Radix sets no data-state on it';

/**
 * Radix Dialog → bits-ui Dialog. `modal` is not mapped: a bits-ui dialog is always modal, so `modal={false}` would be
 * lost (refused as radix-prop). bits-ui sets `data-state` on Close, Title and Description as well, where Radix sets it on
 * Trigger, Overlay and Content only; Title renders a `div` with role="heading" aria-level="2" (Radix: `h2`), Description a
 * `div` (Radix: `p`), which render the same under a CSS reset (Tailwind's preflight).
 */
export const dialog: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Dialog.Root', { element: false, props: open.props, events: open.events }),
  Trigger: bitsPart('Dialog.Trigger'),
  Portal: portal('Dialog'),
  Overlay: bitsPart('Dialog.Overlay', { props: { forceMount: 'forceMount' } }),
  Content: bitsPart('Dialog.Content', { props: { forceMount: 'forceMount' }, events: LAYER_EVENTS }),
  Title: bitsPart('Dialog.Title', { dataDiffers: ['data-state'], differs: OPEN_STATE }),
  Description: bitsPart('Dialog.Description', { dataDiffers: ['data-state'], differs: OPEN_STATE }),
  Close: bitsPart('Dialog.Close', { dataDiffers: ['data-state'], differs: OPEN_STATE }),
};
