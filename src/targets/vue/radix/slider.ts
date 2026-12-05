import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-slider → reka-ui's Slider (the values are reka's model value). */
export const slider: PackageMap = {
  Root: rekaPart('SliderRoot', {
    props: { value: 'modelValue', defaultValue: 'defaultValue', min: 'min', max: 'max', step: 'step', minStepsBetweenThumbs: 'minStepsBetweenThumbs', orientation: 'orientation', dir: 'dir', inverted: 'inverted', disabled: 'disabled', name: 'name' },
    events: { onValueChange: 'update:modelValue', onValueCommit: 'valueCommit' },
    // reka types the model's payload `number[] | undefined`; Radix always passes the values
    definedPayload: ['onValueChange'],
  }),
  Track: rekaPart('SliderTrack'),
  Range: rekaPart('SliderRange'),
  Thumb: rekaPart('SliderThumb'),
};
