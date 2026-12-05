import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-progress → reka-ui's Progress (the value is reka's model value). */
export const progress: PackageMap = {
  Root: rekaPart('ProgressRoot', { props: { value: 'modelValue', max: 'max', getValueLabel: 'getValueLabel' } }),
  Indicator: rekaPart('ProgressIndicator'),
};
