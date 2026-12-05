import { bitsPart, state, type BitsPartMap } from './part.js';

const value = state('value');

/**
 * Radix Tabs → bits-ui Tabs. bits-ui keeps every panel mounted, `hidden` while inactive, which is what Radix's
 * `forceMount` does (without it Radix unmounts an inactive panel; both show nothing of it). Radix's `loop` is a List
 * prop, bits-ui's a Root prop: not mapped. `dir` is not mapped (bits-ui's Tabs take no direction).
 * data-state (active / inactive), data-orientation, data-disabled are the same on every part.
 */
export const tabs: Readonly<Record<string, BitsPartMap>> = {
  Root: { ...bitsPart('Tabs.Root', { props: { ...value.props, orientation: 'orientation', activationMode: 'activationMode' }, events: value.events }), fallbacks: { value: '' } },
  List: bitsPart('Tabs.List'),
  // Radix focuses a tab on a left press (a clicked tab shows its focus ring); bits-ui's does not
  Trigger: bitsPart('Tabs.Trigger', { props: { value: 'value', disabled: 'disabled' }, pressFocus: true }),
  Content: bitsPart('Tabs.Content', { props: { value: 'value', forceMount: { drop: true, why: 'bits-ui keeps every panel mounted (hidden while inactive), as forceMount asks' } } }),
};
