import { bitsPart, type BitsPartMap } from './part.js';

/**
 * Radix Avatar → bits-ui Avatar. `onLoadingStatusChange` (Image) and `delayMs` (Fallback) are Root props in bits-ui:
 * not mapped. bits-ui sets data-status on its parts, which Radix does not.
 */
export const avatar: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('Avatar.Root'),
  Image: bitsPart('Avatar.Image'),
  Fallback: bitsPart('Avatar.Fallback'),
};
