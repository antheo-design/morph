import { LAYER_EVENTS, POPPER_PROPS, portal, rekaPart, type PackageMap } from './part.js';

/**
 * A context menu opens at the pointer: Radix's Content defaults to side right, offset 2, align start and lets a prop
 * change them, reka-ui's takes none of those (nor arrowPadding or updatePositionStrategy), so they are not mapped.
 */
const CONTENT_POPPER = Object.fromEntries(Object.entries(POPPER_PROPS).filter(([key]) => !['side', 'sideOffset', 'align', 'arrowPadding'].includes(key)));

/** A submenu is placed beside its trigger: Radix's SubContent takes no side or align, reka's neither. */
const SUB_POPPER = Object.fromEntries(Object.entries(POPPER_PROPS).filter(([key]) => key !== 'side' && key !== 'align'));

/** A menu's content takes no onOpenAutoFocus in Radix (the menu focuses itself); a submenu's no onCloseAutoFocus either. */
const MENU_EVENTS = Object.fromEntries(Object.entries(LAYER_EVENTS).filter(([key]) => key !== 'onOpenAutoFocus'));
const SUB_EVENTS = Object.fromEntries(Object.entries(MENU_EVENTS).filter(([key]) => key !== 'onCloseAutoFocus'));

/** @radix-ui/react-context-menu → reka-ui's ContextMenu (its items as DropdownMenu's). */
export const contextMenu: PackageMap = {
  Root: rekaPart('ContextMenuRoot', { element: false, props: { modal: 'modal', dir: 'dir' }, events: { onOpenChange: 'update:open' } }),
  Trigger: rekaPart('ContextMenuTrigger', { props: { disabled: 'disabled' } }),
  Portal: portal('ContextMenuPortal'),
  Content: rekaPart('ContextMenuContent', { props: { forceMount: 'forceMount', loop: 'loop', ...CONTENT_POPPER }, events: MENU_EVENTS }),
  Group: rekaPart('ContextMenuGroup'),
  Label: rekaPart('ContextMenuLabel'),
  Item: rekaPart('ContextMenuItem', { props: { disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'select' } }),
  CheckboxItem: rekaPart('ContextMenuCheckboxItem', { props: { checked: 'modelValue', disabled: 'disabled', textValue: 'textValue' }, events: { onCheckedChange: 'update:modelValue', onSelect: 'select' } }),
  RadioGroup: rekaPart('ContextMenuRadioGroup', { props: { value: 'modelValue' }, events: { onValueChange: 'update:modelValue' } }),
  RadioItem: rekaPart('ContextMenuRadioItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'select' } }),
  ItemIndicator: rekaPart('ContextMenuItemIndicator', { props: { forceMount: 'forceMount' } }),
  Separator: rekaPart('ContextMenuSeparator'),
  Arrow: rekaPart('ContextMenuArrow', { props: { width: 'width', height: 'height' } }),
  Sub: rekaPart('ContextMenuSub', { element: false, props: { open: 'open', defaultOpen: 'defaultOpen' }, events: { onOpenChange: 'update:open' } }),
  SubTrigger: rekaPart('ContextMenuSubTrigger', { props: { disabled: 'disabled', textValue: 'textValue' } }),
  SubContent: rekaPart('ContextMenuSubContent', { props: { forceMount: 'forceMount', loop: 'loop', ...SUB_POPPER }, events: SUB_EVENTS }),
};
