import { bitsPart, type BitsPartMap } from './part.js';

/**
 * Radix ScrollArea → bits-ui ScrollArea. bits-ui's Viewport takes no `child` snippet, so Radix's asChild on it is
 * refused, and no `nonce`. bits-ui's Scrollbar requires its orientation, which Radix defaults to vertical: the part is
 * given Radix's default when the source gives none.
 */
export const scrollArea: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('ScrollArea.Root', { props: { type: 'type', dir: 'dir', scrollHideDelay: 'scrollHideDelay' } }),
  Viewport: bitsPart('ScrollArea.Viewport', { noChild: true }),
  Scrollbar: {
    ...bitsPart('ScrollArea.Scrollbar', {
      props: { orientation: 'orientation', forceMount: 'forceMount' },
      differs: 'Radix says data-state="visible" or "hidden" on the scrollbar, bits-ui sets no data-state on it',
    }),
    defaults: { orientation: "'vertical'" },
  },
  Thumb: bitsPart('ScrollArea.Thumb', { props: { forceMount: 'forceMount' } }),
  Corner: bitsPart('ScrollArea.Corner'),
};
