import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-toggle → reka-ui's Toggle (pressed is reka's model value; data-state on / off on both). */
export const toggle: PackageMap = {
  Root: rekaPart('Toggle', {
    props: { pressed: 'modelValue', defaultPressed: 'defaultValue', disabled: 'disabled' },
    events: { onPressedChange: 'update:modelValue' },
  }),
};
