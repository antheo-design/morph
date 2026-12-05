import { LAYER_EVENTS, POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** A submenu is placed beside its trigger: Radix's SubContent takes no side or align, reka's neither. */
const SUB_POPPER = Object.fromEntries(Object.entries(POPPER_PROPS).filter(([key]) => key !== 'side' && key !== 'align'));

/** A menu's content takes no onOpenAutoFocus in Radix (the menu focuses itself); a submenu's no onCloseAutoFocus either. */
const MENU_EVENTS = Object.fromEntries(Object.entries(LAYER_EVENTS).filter(([key]) => key !== 'onOpenAutoFocus'));
const SUB_EVENTS = Object.fromEntries(Object.entries(MENU_EVENTS).filter(([key]) => key !== 'onCloseAutoFocus'));

/**
 * @radix-ui/react-menubar → reka-ui's Menubar (the open menu's value is reka's model value; its menus' items as
 * DropdownMenu's). reka-ui's MenubarRoot renders its bar but takes no as-child, so Radix's asChild on the Root is refused.
 */
export const menubar: PackageMap = {
  Root: rekaPart('MenubarRoot', { props: { value: 'modelValue', defaultValue: 'defaultValue', loop: 'loop', dir: 'dir' }, events: { onValueChange: 'update:modelValue' }, noAsChild: true }),
  Menu: rekaPart('MenubarMenu', { element: false, props: { value: 'value' } }),
  Trigger: rekaPart('MenubarTrigger', { props: { disabled: 'disabled' } }),
  Portal: portal('MenubarPortal'),
  Content: rekaPart('MenubarContent', { props: { forceMount: 'forceMount', loop: 'loop', ...POPPER_PROPS }, events: MENU_EVENTS }),
  Group: rekaPart('MenubarGroup'),
  Label: rekaPart('MenubarLabel'),
  Item: rekaPart('MenubarItem', { props: { disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'select' } }),
  CheckboxItem: rekaPart('MenubarCheckboxItem', { props: { checked: 'modelValue', disabled: 'disabled', textValue: 'textValue' }, events: { onCheckedChange: 'update:modelValue', onSelect: 'select' } }),
  RadioGroup: rekaPart('MenubarRadioGroup', { props: { value: 'modelValue' }, events: { onValueChange: 'update:modelValue' } }),
  RadioItem: rekaPart('MenubarRadioItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'select' } }),
  ItemIndicator: rekaPart('MenubarItemIndicator', { props: { forceMount: 'forceMount' } }),
  Separator: rekaPart('MenubarSeparator'),
  Arrow: rekaPart('MenubarArrow', { props: { width: 'width', height: 'height' } }),
  Sub: rekaPart('MenubarSub', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen' }, events: { onOpenChange: 'update:open' } }),
  SubTrigger: rekaPart('MenubarSubTrigger', { props: { disabled: 'disabled', textValue: 'textValue' } }),
  SubContent: rekaPart('MenubarSubContent', { props: { forceMount: 'forceMount', loop: 'loop', ...SUB_POPPER }, events: SUB_EVENTS }),
};
