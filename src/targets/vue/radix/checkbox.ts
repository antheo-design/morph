import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-checkbox → reka-ui's Checkbox (checked, 'indeterminate' included, is reka's model value). */
export const checkbox: PackageMap = {
  Root: rekaPart('CheckboxRoot', {
    props: { checked: 'modelValue', defaultChecked: 'defaultValue', disabled: 'disabled', required: 'required', name: 'name', value: 'value', id: 'id' },
    events: { onCheckedChange: 'update:modelValue' },
  }),
  Indicator: rekaPart('CheckboxIndicator', { props: { forceMount: 'forceMount' } }),
};
