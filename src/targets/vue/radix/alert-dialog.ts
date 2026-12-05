import { LAYER_EVENTS, portal, rekaPart, type PackageMap } from './part.js';

/** An alert dialog's content cannot be dismissed from outside: Radix's takes no onPointerDownOutside or onInteractOutside. */
const CONTENT_EVENTS = Object.fromEntries(Object.entries(LAYER_EVENTS).filter(([key]) => key !== 'onPointerDownOutside' && key !== 'onInteractOutside'));

/**
 * @radix-ui/react-alert-dialog → reka-ui's AlertDialog. reka-ui focuses the Cancel button when the dialog opens, as
 * Radix does. reka-ui types its Root's props as `AlertDialogProps`.
 */
export const alertDialog: PackageMap = {
  Root: rekaPart('AlertDialogRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen' }, events: { onOpenChange: 'update:open' }, propsType: 'AlertDialogProps' }),
  Trigger: rekaPart('AlertDialogTrigger'),
  Portal: portal('AlertDialogPortal'),
  Overlay: rekaPart('AlertDialogOverlay', { props: { forceMount: 'forceMount' } }),
  Content: rekaPart('AlertDialogContent', { props: { forceMount: 'forceMount' }, events: CONTENT_EVENTS }),
  Title: rekaPart('AlertDialogTitle'),
  Description: rekaPart('AlertDialogDescription'),
  Action: rekaPart('AlertDialogAction'),
  Cancel: rekaPart('AlertDialogCancel'),
};
