import { LAYER_EVENTS, POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-popover → reka-ui's Popover. */
export const popover: PackageMap = {
  Root: rekaPart('PopoverRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen', modal: 'modal' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('PopoverTrigger'),
  Anchor: rekaPart('PopoverAnchor'),
  Portal: portal('PopoverPortal'),
  Content: rekaPart('PopoverContent', { props: { forceMount: 'forceMount', ...POPPER_PROPS }, events: LAYER_EVENTS }),
  Close: rekaPart('PopoverClose'),
  Arrow: rekaPart('PopoverArrow', { props: { width: 'width', height: 'height' } }),
};
