import { bitsPart, type BitsPartMap } from './part.js';

/**
 * Radix Progress → bits-ui Progress. Radix's value defaults to `null` (indeterminate) where bits-ui's defaults to `0`:
 * the Root is given Radix's default (BitsPartMap.defaults). bits-ui has no Indicator: Radix's is a div with data-state,
 * data-value and data-max from the Root's value and max, which the emitter writes from the Root's props as the source
 * gives them (SynthPart.fromProps). Given a number, bits-ui's Root says data-state "loaded" where Radix says "complete"
 * and sets no aria-valuetext: said where a value may reach it. `getValueLabel` (Radix's aria-valuetext) is not mapped.
 * Radix replaces an invalid max (not above 0) by 100 and an out-of-range value by null, with a console error; the map
 * passes them as given.
 */
export const progress: Readonly<Record<string, BitsPartMap>> = {
  Root: {
    ...bitsPart('Progress.Root', { props: { value: 'value', max: 'max' } }),
    defaults: { value: 'null' },
    differsWith: { props: ['value'], why: 'given a number, bits-ui\'s Progress.Root says data-state="loaded" at its max where Radix says "complete", and sets no aria-valuetext where Radix sets the percentage' },
  },
  Indicator: {
    ...bitsPart('Progress.Root'),
    synth: {
      tag: 'div',
      parent: 'Root',
      params: ['value', 'max'],
      fromProps: { value: 'null', max: '100' },
      attrs: { 'data-state': "value == null ? 'indeterminate' : value === max ? 'complete' : 'loading'", 'data-value': 'value ?? undefined', 'data-max': 'max' },
    },
  },
};
