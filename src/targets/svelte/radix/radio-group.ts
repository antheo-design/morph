import { bitsPart, state, type BitsPartMap } from './part.js';

const value = state('value');

/**
 * Radix RadioGroup → bits-ui RadioGroup. `dir` is not a bits-ui prop: it stays the root's attribute, as Radix sets it,
 * and bits-ui's arrow keys follow the root's computed direction, as Radix's follow `dir`. bits-ui has no
 * Indicator component: its Item gives `{ checked }` to its `children` snippet, and the emitter writes Radix's Indicator
 * there, as Radix renders it (a span with data-state while the item is checked, and data-disabled when the item is given
 * disabled). data-state (checked / unchecked) and data-disabled on Item are the same.
 */
export const radioGroup: Readonly<Record<string, BitsPartMap>> = {
  Root: {
    ...bitsPart('RadioGroup.Root', { props: { ...value.props, disabled: 'disabled', required: 'required', name: 'name', orientation: 'orientation', loop: 'loop' }, events: value.events }),
    fallbacks: { value: '' },
  },
  Item: bitsPart('RadioGroup.Item', { props: { value: 'value', disabled: 'disabled' } }),
  Indicator: {
    ...bitsPart('RadioGroup.Item', { props: { forceMount: 'forceMount' } }),
    synth: {
      tag: 'span',
      parent: 'Item',
      params: ['checked'],
      when: 'checked',
      attrs: { 'data-state': "checked ? 'checked' : 'unchecked'" },
    },
  },
};
