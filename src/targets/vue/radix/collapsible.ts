import { rekaPart, type PackageMap } from './part.js';

/**
 * @radix-ui/react-collapsible → reka-ui's Collapsible. Radix's Root renders a div (it takes asChild), as reka's does.
 * reka removes the closed content (its `unmountOnHide` is on by default), as Radix does; it sets the content's size as
 * `--reka-collapsible-content-height` / `-width` (see index: REKA_CSS_VARIABLES).
 */
export const collapsible: PackageMap = {
  Root: rekaPart('CollapsibleRoot', { props: { open: 'open', defaultOpen: 'defaultOpen', disabled: 'disabled' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('CollapsibleTrigger'),
  Content: rekaPart('CollapsibleContent', { props: { forceMount: 'forceMount' } }),
};
