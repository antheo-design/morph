import { bitsPart, type BitsPartMap } from './part.js';

/**
 * Radix AspectRatio → bits-ui AspectRatio. Both render a relative wrapper whose bottom padding is the ratio and an
 * absolutely placed div inside it that takes the part's props (bits-ui merges a style given to it with its own).
 */
export const aspectRatio: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('AspectRatio.Root', { props: { ratio: 'ratio' } }),
};
