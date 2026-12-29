import { LAYER_EVENTS, POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-popover → reka-ui's Popover. */
export const popover: PackageMap = {
  Root: rekaPart('PopoverRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen', modal: 'modal' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('PopoverTrigger'),
  Anchor: rekaPart('PopoverAnchor', { differs: 'reka-ui builds the trigger anew once there is an anchor, so when the popover closes it does not give the focus back to the trigger, where Radix does' }),
  Portal: portal('PopoverPortal'),
  Content: rekaPart('PopoverContent', {
    props: { forceMount: 'forceMount', ...POPPER_PROPS },
    events: LAYER_EVENTS,
    differs: "reka-ui names the open popover by its trigger, where Radix gives it no name of its own; and when nothing in it takes the focus, reka-ui leaves the focus on the trigger, where Radix moves it to the popover",
  }),
  Close: rekaPart('PopoverClose'),
  Arrow: rekaPart('PopoverArrow', { props: { width: 'width', height: 'height' } }),
};
