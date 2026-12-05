import { bitsPart, state, type BitsPartMap } from './part.js';

const value = state('value');

/**
 * Radix NavigationMenu → bits-ui NavigationMenu. The content takes Radix's escape and outside-press callbacks under
 * bits-ui's names (bits-ui's `onInteractOutside` is the pointer press outside, Radix's `onPointerDownOutside`). bits-ui
 * sets the viewport's size as `--bits-navigation-menu-viewport-width` / `-height`; the Viewport is given Radix's names
 * as aliases, which shadcn's viewport classes read.
 */
export const navigationMenu: Readonly<Record<string, BitsPartMap>> = {
  Root: { ...bitsPart('NavigationMenu.Root', { props: { ...value.props, dir: 'dir', orientation: 'orientation', delayDuration: 'delayDuration', skipDelayDuration: 'skipDelayDuration' }, events: value.events }), fallbacks: { value: '' } },
  Sub: { ...bitsPart('NavigationMenu.Sub', { props: { ...value.props, orientation: 'orientation' }, events: value.events }), fallbacks: { value: '' } },
  List: bitsPart('NavigationMenu.List'),
  Item: bitsPart('NavigationMenu.Item', { props: { value: 'value' } }),
  Trigger: bitsPart('NavigationMenu.Trigger', { props: { disabled: 'disabled' } }),
  Link: bitsPart('NavigationMenu.Link', { props: { active: 'active' }, events: { onSelect: 'onSelect' } }),
  Indicator: bitsPart('NavigationMenu.Indicator', { props: { forceMount: 'forceMount' } }),
  Content: bitsPart('NavigationMenu.Content', {
    props: { forceMount: 'forceMount' },
    events: { onEscapeKeyDown: 'onEscapeKeydown', onPointerDownOutside: 'onInteractOutside', onFocusOutside: 'onFocusOutside' },
  }),
  Viewport: bitsPart('NavigationMenu.Viewport', {
    props: { forceMount: 'forceMount' },
    cssVars: { '--radix-navigation-menu-viewport-width': '--bits-navigation-menu-viewport-width', '--radix-navigation-menu-viewport-height': '--bits-navigation-menu-viewport-height' },
  }),
};
