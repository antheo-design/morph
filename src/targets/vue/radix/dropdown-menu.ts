import { LAYER_EVENTS, POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/** A submenu is placed beside its trigger: Radix's SubContent takes no side or align, reka's neither. */
const SUB_POPPER = Object.fromEntries(Object.entries(POPPER_PROPS).filter(([key]) => key !== 'side' && key !== 'align'));

/** A menu's content takes no onOpenAutoFocus in Radix (the menu focuses itself); a submenu's no onCloseAutoFocus either. */
const MENU_EVENTS = Object.fromEntries(Object.entries(LAYER_EVENTS).filter(([key]) => key !== 'onOpenAutoFocus'));
const SUB_EVENTS = Object.fromEntries(Object.entries(MENU_EVENTS).filter(([key]) => key !== 'onCloseAutoFocus'));

/** @radix-ui/react-dropdown-menu → reka-ui's DropdownMenu. */
export const dropdownMenu: PackageMap = {
  Root: rekaPart('DropdownMenuRoot', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen', modal: 'modal', dir: 'dir' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('DropdownMenuTrigger', { props: { disabled: 'disabled' } }),
  Portal: portal('DropdownMenuPortal'),
  Content: rekaPart('DropdownMenuContent', {
    props: { forceMount: 'forceMount', loop: 'loop', ...POPPER_PROPS },
    events: MENU_EVENTS,
    differs: "when the menu is opened with Enter or Space, Radix moves focus to its first item, while reka-ui focuses the menu content itself; after an item is picked with the mouse, Radix's trigger shows its focus ring, while reka-ui's does not",
  }),
  Group: rekaPart('DropdownMenuGroup'),
  Label: rekaPart('DropdownMenuLabel'),
  Item: rekaPart('DropdownMenuItem', { props: { disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'select' } }),
  CheckboxItem: rekaPart('DropdownMenuCheckboxItem', { props: { checked: 'modelValue', disabled: 'disabled', textValue: 'textValue' }, events: { onCheckedChange: 'update:modelValue', onSelect: 'select' } }),
  RadioGroup: rekaPart('DropdownMenuRadioGroup', { props: { value: 'modelValue' }, events: { onValueChange: 'update:modelValue' } }),
  RadioItem: rekaPart('DropdownMenuRadioItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'select' } }),
  ItemIndicator: rekaPart('DropdownMenuItemIndicator', { props: { forceMount: 'forceMount' } }),
  Separator: rekaPart('DropdownMenuSeparator'),
  Arrow: rekaPart('DropdownMenuArrow', { props: { width: 'width', height: 'height' } }),
  Sub: rekaPart('DropdownMenuSub', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen' }, events: { onOpenChange: 'update:open' } }),
  SubTrigger: rekaPart('DropdownMenuSubTrigger', { props: { disabled: 'disabled', textValue: 'textValue' } }),
  SubContent: rekaPart('DropdownMenuSubContent', { props: { forceMount: 'forceMount', loop: 'loop', ...SUB_POPPER }, events: SUB_EVENTS }),
};
