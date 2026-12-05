import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-radio-group → reka-ui's RadioGroup (the chosen item's value is reka's model value). */
export const radioGroup: PackageMap = {
  Root: rekaPart('RadioGroupRoot', {
    props: { value: 'modelValue', defaultValue: 'defaultValue', disabled: 'disabled', required: 'required', name: 'name', orientation: 'orientation', dir: 'dir', loop: 'loop' },
    events: { onValueChange: 'update:modelValue' },
  }),
  Item: rekaPart('RadioGroupItem', { props: { value: 'value', disabled: 'disabled', required: 'required', id: 'id' } }),
  Indicator: rekaPart('RadioGroupIndicator', { props: { forceMount: 'forceMount' } }),
};
