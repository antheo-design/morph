import { rekaPart, type PackageMap } from './part.js';

/** @radix-ui/react-tabs → reka-ui's Tabs (the selected tab is reka's model value). */
export const tabs: PackageMap = {
  Root: rekaPart('TabsRoot', {
    props: { value: 'modelValue', defaultValue: 'defaultValue', orientation: 'orientation', dir: 'dir', activationMode: 'activationMode' },
    events: { onValueChange: 'update:modelValue' },
  }),
  List: rekaPart('TabsList', { props: { loop: 'loop' } }),
  // Radix's trigger focuses itself on a left press (so a clicked tab shows its focus-visible ring); reka's does not
  Trigger: rekaPart('TabsTrigger', { props: { value: 'value', disabled: 'disabled' }, pressFocus: true }),
  Content: rekaPart('TabsContent', { props: { value: 'value', forceMount: 'forceMount' } }),
};
