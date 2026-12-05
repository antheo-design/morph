import { bitsPart, type BitsPartMap } from './part.js';

/** Radix Label → bits-ui Label (a `label` element in both). */
export const label: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Label.Root'),
};
