import { LAYER_EVENTS, portal, rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-dialog → reka-ui's Dialog. */
export const dialog: PackageMap = {
  Root: rekaPart('DialogRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen', modal: 'modal' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('DialogTrigger'),
  Portal: portal('DialogPortal'),
  Overlay: rekaPart('DialogOverlay', { props: { forceMount: 'forceMount' } }),
  Content: rekaPart('DialogContent', { props: { forceMount: 'forceMount' }, events: LAYER_EVENTS }),
  Title: rekaPart('DialogTitle'),
  Description: rekaPart('DialogDescription'),
  Close: rekaPart('DialogClose'),
};
