import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-scroll-area → reka-ui's ScrollArea. */
export const scrollArea: PackageMap = {
  Root: rekaPart('ScrollAreaRoot', { props: { type: 'type', dir: 'dir', scrollHideDelay: 'scrollHideDelay' } }),
  // reka-ui's viewport is tabindex="0" unless given one; Radix's takes no focus (measured: a click inside focused it in
  // Vue only, 98.57% on the scroll steps after)
  Viewport: { ...rekaPart('ScrollAreaViewport', { props: { nonce: 'nonce' } }), noFocus: true },
  Scrollbar: rekaPart('ScrollAreaScrollbar', { props: { orientation: 'orientation', forceMount: 'forceMount' } }),
  Thumb: rekaPart('ScrollAreaThumb'),
  Corner: rekaPart('ScrollAreaCorner'),
};
