import { POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-tooltip → reka-ui's Tooltip. */
export const tooltip: PackageMap = {
  Provider: rekaPart('TooltipProvider', { element: false, props: { delayDuration: 'delayDuration', skipDelayDuration: 'skipDelayDuration', disableHoverableContent: 'disableHoverableContent' } }),
  Root: rekaPart('TooltipRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen', delayDuration: 'delayDuration', disableHoverableContent: 'disableHoverableContent' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('TooltipTrigger'),
  Portal: portal('TooltipPortal'),
  Content: rekaPart('TooltipContent', {
    props: { forceMount: 'forceMount', ...POPPER_PROPS },
    events: { onEscapeKeyDown: 'escapeKeyDown', onPointerDownOutside: 'pointerDownOutside' },
    differs: 'reka-ui puts data-state on a plain content div and role="tooltip" on a separate visually hidden copy of the text, where Radix puts both on the content',
  }),
  Arrow: rekaPart('TooltipArrow', { props: { width: 'width', height: 'height' } }),
};
