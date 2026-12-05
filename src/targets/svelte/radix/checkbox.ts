import { bitsPart, state, type BitsPartMap } from './part.js';

const checked = state('checked');

/**
 * Radix Checkbox → bits-ui Checkbox. Radix's `checked` may be 'indeterminate'; bits-ui's is a boolean with a separate
 * `indeterminate` prop: the emitter gives bits-ui both (`checked` is the value being true, `indeterminate` it being the
 * string), and Radix's callback the boolean bits-ui sets, as Radix gives it after a click. bits-ui has
 * no Indicator component: its Root gives `{ checked, indeterminate }` to its `children` snippet, and the emitter writes
 * Radix's Indicator there, as Radix renders it (a span while checked or indeterminate, with data-state, data-disabled
 * and pointer-events: none). data-state (checked / unchecked / indeterminate) and data-disabled on Root are the same.
 */
export const checkbox: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Checkbox.Root', { props: { ...checked.props, required: 'required', disabled: 'disabled', name: 'name', value: 'value' }, events: checked.events, indeterminate: 'indeterminate' }),
  Indicator: {
    ...bitsPart('Checkbox.Root', { props: { forceMount: 'forceMount' } }),
    synth: {
      tag: 'span',
      parent: 'Root',
      params: ['checked', 'indeterminate'],
      when: 'indeterminate || checked',
      attrs: { 'data-state': "indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked'" },
      style: { 'pointer-events': 'none' },
    },
  },
};
