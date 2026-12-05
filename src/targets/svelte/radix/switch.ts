import { bitsPart, state, type BitsPartMap } from './part.js';

const checked = state('checked');

/**
 * Radix Switch → bits-ui Switch. `disabled`, `name` and `value` are button attributes in Radix and props of the same
 * name in bits-ui. data-state (checked / unchecked) and data-disabled are the same on Root and Thumb.
 */
export const switchParts: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Switch.Root', { props: { ...checked.props, required: 'required', disabled: 'disabled', name: 'name', value: 'value' }, events: checked.events }),
  Thumb: bitsPart('Switch.Thumb'),
};
