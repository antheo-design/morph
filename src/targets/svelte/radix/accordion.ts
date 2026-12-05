import { bitsPart, state, type BitsPartMap } from './part.js';

const value = state('value');

/**
 * Radix Accordion → bits-ui Accordion. A bits-ui single accordion always lets its open item close, which is Radix's
 * `collapsible`; without it Radix keeps the open item open, and the emitter says so (radix-behaviour). `dir` is not
 * mapped. Header renders a `div` with role="heading" aria-level (Radix: `h3`), the same under a CSS reset. bits-ui sets
 * the content's size as `--bits-accordion-content-height`/`-width`; the Content is given Radix's names as aliases, which
 * shadcn's accordion animations read. data-state (open / closed), data-disabled, data-orientation are the same.
 */
export const accordion: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Accordion.Root', {
    props: { type: 'type', ...value.props, disabled: 'disabled', orientation: 'orientation', collapsible: { drop: true, why: "a bits-ui single accordion always lets the open item close, which is what collapsible asks" } },
    events: value.events,
    discriminated: true,
  }),
  Item: bitsPart('Accordion.Item', { props: { value: 'value', disabled: 'disabled' } }),
  Header: bitsPart('Accordion.Header'),
  Trigger: bitsPart('Accordion.Trigger'),
  Content: bitsPart('Accordion.Content', {
    props: { forceMount: 'forceMount' },
    cssVars: { '--radix-accordion-content-height': '--bits-accordion-content-height', '--radix-accordion-content-width': '--bits-accordion-content-width' },
    differs: "bits-ui's content has no role=\"region\" and no aria-labelledby naming its trigger (Radix sets both), and stays in the page while closed, hidden (Radix removes it)",
  }),
};
