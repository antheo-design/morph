import { bitsPart, LAYER_EVENTS, menuItemIndicator, POPPER_PROPS, portal, state, type BitsPartMap } from './part.js';

const open = state('open');
const checked = state('checked');

const without = <T>(map: Record<string, T>, ...names: string[]): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => !names.includes(k)));
/** a menu content has no open auto-focus callback in Radix */
const MENU_EVENTS = without(LAYER_EVENTS, 'onOpenAutoFocus');
/** a sub-content has no focus callback and no `side` (it opens beside its trigger) */
const SUB_EVENTS = without(MENU_EVENTS, 'onCloseAutoFocus');
const SUB_POPPER = without(POPPER_PROPS, 'side');
/** the menu opens at the pointer: Radix's side, sideOffset and align defaults (right, 2, start) are not mapped */
const CONTENT_POPPER = without(POPPER_PROPS, 'side', 'sideOffset', 'align', 'arrowPadding');

/**
 * Radix ContextMenu → bits-ui ContextMenu (bits-ui's Menu parts, as DropdownMenu's). Radix's Root takes no default of
 * its open state: `open` is not mapped, only the callback. `modal` is not mapped. Label is Radix's plain div (bits-ui's
 * GroupHeading must sit in a Group). ItemIndicator is Radix's span, written inside its item's `children` snippet (see
 * part: menuItemIndicator).
 */
export const contextMenu: Readonly<Record<string, BitsPartMap>> = {
  Root: bitsPart('ContextMenu.Root', { element: false, props: { dir: 'dir' }, events: { onOpenChange: 'onOpenChange' } }),
  Trigger: {
    ...bitsPart('ContextMenu.Trigger', {
      props: { disabled: 'disabled' },
      differs: "bits-ui's ContextMenu.Trigger renders a div where Radix renders a span, so without a class that sets its display it is a block, not inline",
    }),
    noFocus: true,
  },
  Portal: portal('ContextMenu'),
  // Radix's menu content sets `outline: none` under its style; bits-ui's shows the browser's focus outline when it
  // takes focus on a right click (measured 98.86% on open without it)
  Content: {
    ...bitsPart('ContextMenu.Content', {
      props: { forceMount: 'forceMount', loop: 'loop', ...CONTENT_POPPER },
      events: MENU_EVENTS,
    }),
    radixStyle: 'outline: none',
  },
  Group: bitsPart('ContextMenu.Group'),
  Label: { ...bitsPart('ContextMenu.Group'), plain: 'div' },
  Item: bitsPart('ContextMenu.Item', { props: { disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'onSelect' } }),
  CheckboxItem: bitsPart('ContextMenu.CheckboxItem', { props: { ...checked.props, disabled: 'disabled', textValue: 'textValue' }, events: { ...checked.events, onSelect: 'onSelect' }, indeterminate: 'indeterminate' }),
  RadioGroup: { ...bitsPart('ContextMenu.RadioGroup', { props: { value: 'value' }, events: { onValueChange: 'onValueChange' } }), fallbacks: { value: '' } },
  RadioItem: bitsPart('ContextMenu.RadioItem', { props: { value: 'value', disabled: 'disabled', textValue: 'textValue' }, events: { onSelect: 'onSelect' } }),
  ItemIndicator: menuItemIndicator('ContextMenu'),
  Separator: bitsPart('ContextMenu.Separator'),
  Arrow: bitsPart('ContextMenu.Arrow'),
  Sub: bitsPart('ContextMenu.Sub', { element: false, props: open.props, events: open.events }),
  SubTrigger: bitsPart('ContextMenu.SubTrigger', { props: { disabled: 'disabled', textValue: 'textValue' } }),
  SubContent: bitsPart('ContextMenu.SubContent', { props: { forceMount: 'forceMount', loop: 'loop', ...SUB_POPPER }, events: SUB_EVENTS }),
};
