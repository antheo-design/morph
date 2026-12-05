import { LAYER_EVENTS, rekaPart, type PackageMap } from './part.js';

/** A navigation menu's content is a dismissable layer that moves no focus on its own: no auto-focus callbacks. */
const CONTENT_EVENTS = Object.fromEntries(Object.entries(LAYER_EVENTS).filter(([key]) => key !== 'onOpenAutoFocus' && key !== 'onCloseAutoFocus'));

/**
 * @radix-ui/react-navigation-menu → reka-ui's NavigationMenu (the open item's value is reka's model value). reka-ui
 * sets the viewport's size as `--reka-navigation-menu-viewport-width` / `-height` (see index: REKA_CSS_VARIABLES).
 */
export const navigationMenu: PackageMap = {
  Root: rekaPart('NavigationMenuRoot', {
    props: { value: 'modelValue', defaultValue: 'defaultValue', dir: 'dir', orientation: 'orientation', delayDuration: 'delayDuration', skipDelayDuration: 'skipDelayDuration' },
    events: { onValueChange: 'update:modelValue' },
  }),
  Sub: rekaPart('NavigationMenuSub', { props: { value: 'modelValue', defaultValue: 'defaultValue', orientation: 'orientation' }, events: { onValueChange: 'update:modelValue' } }),
  List: rekaPart('NavigationMenuList'),
  Item: rekaPart('NavigationMenuItem', { props: { value: 'value' } }),
  Trigger: rekaPart('NavigationMenuTrigger', { props: { disabled: 'disabled' } }),
  Link: rekaPart('NavigationMenuLink', { props: { active: 'active' }, events: { onSelect: 'select' } }),
  Indicator: rekaPart('NavigationMenuIndicator', { props: { forceMount: 'forceMount' } }),
  Content: rekaPart('NavigationMenuContent', { props: { forceMount: 'forceMount' }, events: CONTENT_EVENTS }),
  Viewport: rekaPart('NavigationMenuViewport', { props: { forceMount: 'forceMount' } }),
};
