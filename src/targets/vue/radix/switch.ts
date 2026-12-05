import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-switch → reka-ui's Switch (checked is reka's model value). */
export const switchMap: PackageMap = {
  Root: rekaPart('SwitchRoot', {
    props: { checked: 'modelValue', defaultChecked: 'defaultValue', disabled: 'disabled', required: 'required', name: 'name', value: 'value', id: 'id' },
    events: { onCheckedChange: 'update:modelValue' },
  }),
  Thumb: rekaPart('SwitchThumb'),
};
