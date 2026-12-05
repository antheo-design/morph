import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-accordion → reka-ui's Accordion (the open item or items are reka's model value). */
export const accordion: PackageMap = {
  Root: rekaPart('AccordionRoot', {
    props: { type: 'type', value: 'modelValue', defaultValue: 'defaultValue', collapsible: 'collapsible', disabled: 'disabled', dir: 'dir', orientation: 'orientation' },
    events: { onValueChange: 'update:modelValue' },
  }),
  Item: rekaPart('AccordionItem', { props: { value: 'value', disabled: 'disabled' } }),
  Header: rekaPart('AccordionHeader'),
  Trigger: rekaPart('AccordionTrigger'),
  Content: rekaPart('AccordionContent', { props: { forceMount: 'forceMount' } }),
};
