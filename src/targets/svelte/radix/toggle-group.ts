import { bitsPart, state, type BitsPartMap } from './part.js';

const value = state('value');

/**
 * Radix ToggleGroup → bits-ui ToggleGroup. As with Accordion, the value's type follows `type` (a string for "single",
 * a list for "multiple"), so a wrapper spreading its rest props cannot hold the state for its callers (discriminated).
 * `dir` is not a bits-ui prop: it stays the root's attribute, as Radix sets it, and bits-ui's arrow keys follow the
 * root's computed direction. data-state (on / off), data-disabled and
 * data-orientation are the same on Root and Item.
 */
export const toggleGroup: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('ToggleGroup.Root', {
    props: { type: 'type', ...value.props, disabled: 'disabled', loop: 'loop', orientation: 'orientation', rovingFocus: 'rovingFocus' },
    events: value.events,
    discriminated: true,
  }),
  Item: bitsPart('ToggleGroup.Item', { props: { value: 'value', disabled: 'disabled' } }),
};
