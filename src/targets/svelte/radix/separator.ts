import { bitsPart, type BitsPartMap } from './part.js';

/** Radix Separator → bits-ui Separator; data-orientation the same. */
export const separator: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Separator.Root', { props: { orientation: 'orientation', decorative: 'decorative' } }),
};
