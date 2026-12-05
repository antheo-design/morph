import { bitsPart, state, type BitsPartMap } from './part.js';

const open = state('open');

/**
 * Radix Collapsible → bits-ui Collapsible. Radix's Root renders a div (it takes asChild), as bits-ui's does. bits-ui
 * sets the content's size as `--bits-collapsible-content-height` / `-width`; the Content is given Radix's names as
 * aliases, which shadcn's animations read. data-state (open / closed) and data-disabled are the same on every part.
 */
export const collapsible: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Collapsible.Root', { props: { ...open.props, disabled: 'disabled' }, events: open.events }),
  Trigger: bitsPart('Collapsible.Trigger'),
  Content: bitsPart('Collapsible.Content', {
    props: { forceMount: 'forceMount' },
    cssVars: { '--radix-collapsible-content-height': '--bits-collapsible-content-height', '--radix-collapsible-content-width': '--bits-collapsible-content-width' },
    differs: "bits-ui's content stays in the page while closed, hidden (Radix removes it)",
  }),
};
