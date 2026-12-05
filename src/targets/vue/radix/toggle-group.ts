import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-toggle-group → reka-ui's ToggleGroup (the pressed item or items are reka's model value). */
export const toggleGroup: PackageMap = {
  Root: rekaPart('ToggleGroupRoot', {
    props: { type: 'type', value: 'modelValue', defaultValue: 'defaultValue', disabled: 'disabled', rovingFocus: 'rovingFocus', loop: 'loop', orientation: 'orientation', dir: 'dir' },
    events: { onValueChange: 'update:modelValue' },
    differs:
      'reka-ui renders the group\'s items as toggle buttons with aria-pressed, where Radix renders a single group as a radiogroup of radio items with aria-checked (and a multiple group as a toolbar), so assistive technology announces them differently',
  }),
  Item: rekaPart('ToggleGroupItem', { props: { value: 'value', disabled: 'disabled' } }),
};
