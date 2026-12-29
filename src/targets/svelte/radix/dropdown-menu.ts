import { bitsPart, LAYER_EVENTS, menuItemIndicator, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');
const checked = state('checked');

const without = <T>(map: Record<string, T>, ...names: string[]): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => !names.includes(k)));
/** a menu content has no open auto-focus callback in Radix */
const MENU_EVENTS = without(LAYER_EVENTS, 'onOpenAutoFocus');
/** a sub-content has no focus callback and no `side` (it opens beside its trigger) */
const SUB_EVENTS = without(MENU_EVENTS, 'onCloseAutoFocus');
const SUB_POPPER = without(POPPER_PROPS, 'side');

/**
 * Radix DropdownMenu → bits-ui DropdownMenu. `modal` is not mapped. Label is Radix's plain div (bits-ui's GroupHeading
 * must sit in a Group, where Radix's Label may sit anywhere). ItemIndicator is Radix's
 * span, written inside its item's `children` snippet (see part: menuItemIndicator). Radix's RadioGroup has no default of its value: a given value stays the
 * parent's (a function binding). Radix's `--radix-dropdown-menu-*` custom properties are bits-ui's (see index:
 * cssVariable).
 */
export const dropdownMenu: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('DropdownMenu.Root', { element: false, props: { ...open.props, dir: 'dir' }, events: open.events }),
  Trigger: bitsPart('DropdownMenu.Trigger'),
  Portal: portal('DropdownMenu'),
  // Radix's menu content sets `outline: none` under its style; bits-ui's shows the browser's focus outline when the menu
  // is opened again after the keyboard was used (measured 90.58% on that step without it)
  Content: {
    ...bitsPart('DropdownMenu.Content', {
      props: { forceMount: 'forceMount', loop: 'loop', ...POPPER_PROPS },
      events: MENU_EVENTS,
      differs: "bits-ui's menu has no aria-labelledby pointing at its trigger, so the open menu is named by its own text where Radix names it by the trigger; after an item is picked with the mouse, Radix's trigger shows its focus ring, while bits-ui's does not",
    }),
    radixStyle: 'outline: none',
  },
  Group: bitsPart('DropdownMenu.Group'),
  // Radix's MenuLabel is `<Primitive.div {...props}>`; bits-ui's GroupHeading must sit in a Group: the div itself
  Label: { ...bitsPart('DropdownMenu.Group'), plain: 'div' },
  Item: bitsPart('DropdownMenu.Item', { props: { disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'onSelect' } }),
  CheckboxItem: bitsPart('DropdownMenu.CheckboxItem', { props: { ...checked.props, disabled: 'disabled', textValue: 'textValue' }, events: { ...checked.events, onSelect: 'onSelect' }, indeterminate: 'indeterminate' }),
  RadioGroup: { ...bitsPart('DropdownMenu.RadioGroup', { props: { value: 'value' }, events: { onValueChange: 'onValueChange' } }), fallbacks: { value: '' } },
  RadioItem: bitsPart('DropdownMenu.RadioItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'onSelect' } }),
  ItemIndicator: menuItemIndicator('DropdownMenu'),
  Separator: bitsPart('DropdownMenu.Separator'),
  Arrow: bitsPart('DropdownMenu.Arrow'),
  Sub: bitsPart('DropdownMenu.Sub', { element: false, props: open.props, events: open.events }),
  SubTrigger: bitsPart('DropdownMenu.SubTrigger', { props: { disabled: 'disabled', textValue: 'textValue' } }),
  SubContent: bitsPart('DropdownMenu.SubContent', { props: { forceMount: 'forceMount', loop: 'loop', ...SUB_POPPER }, events: SUB_EVENTS }),
};
