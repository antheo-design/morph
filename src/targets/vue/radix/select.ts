import { POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-select → reka-ui's Select (the chosen value is reka's model value). */
export const select: PackageMap = {
  Root: rekaPart('SelectRoot', {
    element: false,
    props: { value: 'modelValue', defaultValue: 'defaultValue', open: 'open', defaultOpen: 'defaultOpen', dir: 'dir', name: 'name', autoComplete: 'autocomplete', disabled: 'disabled', required: 'required' },
    events: { onValueChange: 'update:modelValue', onOpenChange: 'update:open' },
  }),
  Trigger: rekaPart('SelectTrigger', { props: { disabled: 'disabled' } }),
  Value: rekaPart('SelectValue', { props: { placeholder: 'placeholder' } }),
  Icon: rekaPart('SelectIcon'),
  Portal: portal('SelectPortal'),
  Content: rekaPart('SelectContent', {
    props: { position: 'position', ...POPPER_PROPS },
    events: { onEscapeKeyDown: 'escapeKeyDown', onPointerDownOutside: 'pointerDownOutside', onCloseAutoFocus: 'closeAutoFocus' },
  }),
  Viewport: rekaPart('SelectViewport', { props: { nonce: 'nonce' } }),
  Item: rekaPart('SelectItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' } }),
  ItemText: rekaPart('SelectItemText'),
  ItemIndicator: rekaPart('SelectItemIndicator', {
    differs: 'reka-ui\'s indicator says data-state="checked" on the chosen item, where Radix\'s indicator carries no data-state',
  }),
  Group: rekaPart('SelectGroup'),
  Label: rekaPart('SelectLabel'),
  Separator: rekaPart('SelectSeparator'),
  ScrollUpButton: rekaPart('SelectScrollUpButton'),
  ScrollDownButton: rekaPart('SelectScrollDownButton'),
  Arrow: rekaPart('SelectArrow', { props: { width: 'width', height: 'height' } }),
};
