import { bitsPart, LAYER_EVENTS, menuItemIndicator, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const value = state('value');
const open = state('open');
const checked = state('checked');

const without = <T>(map: Record<string, T>, ...names: string[]): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => !names.includes(k)));
/** a menu content has no open auto-focus callback in Radix */
const MENU_EVENTS = without(LAYER_EVENTS, 'onOpenAutoFocus');
/** a sub-content has no focus callback and no `side` (it opens beside its trigger) */
const SUB_EVENTS = without(MENU_EVENTS, 'onCloseAutoFocus');
const SUB_POPPER = without(POPPER_PROPS, 'side');

/**
 * Radix Menubar → bits-ui Menubar (bits-ui's Menu parts, as DropdownMenu's). The open menu's value is bits-ui's
 * `value`. Label is Radix's plain div (bits-ui's GroupHeading must sit in a Group). ItemIndicator is Radix's span,
 * written inside its item's `children` snippet (see part: menuItemIndicator).
 */
export const menubar: Readonly<Record<string, BitsPartMap>> = {
  Root: { ...bitsPart('Menubar.Root', { props: { ...value.props, loop: 'loop', dir: 'dir' }, events: value.events }), fallbacks: { value: '' } },
  Menu: bitsPart('Menubar.Menu', { element: false, props: { value: 'value' } }),
  Trigger: bitsPart('Menubar.Trigger', { props: { disabled: 'disabled' } }),
  Portal: portal('Menubar'),
  Content: bitsPart('Menubar.Content', { props: { forceMount: 'forceMount', loop: 'loop', ...POPPER_PROPS }, events: MENU_EVENTS }),
  Group: bitsPart('Menubar.Group'),
  Label: { ...bitsPart('Menubar.Group'), plain: 'div' },
  Item: bitsPart('Menubar.Item', { props: { disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'onSelect' } }),
  CheckboxItem: bitsPart('Menubar.CheckboxItem', { props: { ...checked.props, disabled: 'disabled', textValue: 'textValue' }, events: { ...checked.events, onSelect: 'onSelect' }, indeterminate: 'indeterminate' }),
  RadioGroup: { ...bitsPart('Menubar.RadioGroup', { props: { value: 'value' }, events: { onValueChange: 'onValueChange' } }), fallbacks: { value: '' } },
  RadioItem: bitsPart('Menubar.RadioItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'onSelect' } }),
  ItemIndicator: menuItemIndicator('Menubar'),
  Separator: bitsPart('Menubar.Separator'),
  Arrow: bitsPart('Menubar.Arrow'),
  Sub: bitsPart('Menubar.Sub', { element: false, props: open.props, events: open.events }),
  SubTrigger: bitsPart('Menubar.SubTrigger', { props: { disabled: 'disabled', textValue: 'textValue' } }),
  SubContent: bitsPart('Menubar.SubContent', { props: { forceMount: 'forceMount', loop: 'loop', ...SUB_POPPER }, events: SUB_EVENTS }),
};
