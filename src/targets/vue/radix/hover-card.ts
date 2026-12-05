import { LAYER_EVENTS, POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** A hover card's content takes Radix's DismissableLayer callbacks only (it moves no focus, so no auto-focus callbacks). */
const CONTENT_EVENTS = Object.fromEntries(Object.entries(LAYER_EVENTS).filter(([key]) => key !== 'onOpenAutoFocus' && key !== 'onCloseAutoFocus'));

/** @radix-ui/react-hover-card → reka-ui's HoverCard (both open after 700 ms and close after 300 ms by default). */
export const hoverCard: PackageMap = {
  Root: rekaPart('HoverCardRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen', openDelay: 'openDelay', closeDelay: 'closeDelay' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('HoverCardTrigger'),
  Portal: portal('HoverCardPortal'),
  Content: rekaPart('HoverCardContent', { props: { forceMount: 'forceMount', ...POPPER_PROPS }, events: CONTENT_EVENTS }),
  Arrow: rekaPart('HoverCardArrow', { props: { width: 'width', height: 'height' } }),
};
