import { use, useEffect, useRef, type ReactNode } from 'react';
import { View, type HostInstance } from 'react-native';
import { Form } from './form-scope';

export interface HiddenProps {
  name?: string;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  disabled?: boolean;
}

/** An `<input type="hidden">`: a value the form sends. Its view takes no room and only marks its place among the fields. */
export function Hidden({ name, value, defaultValue, disabled = false }: HiddenProps): ReactNode {
  const form = use(Form);
  const place = useRef<HostInstance>(null);
  const sent = String(value ?? defaultValue ?? '');
  useEffect(() => form?.add({ name, disabled, entries: () => [sent], reset: () => {}, problem: () => null, focus: () => {}, node: () => place.current }), [form, name, disabled, sent]);
  return <View ref={place} style={{ display: 'none' }} />;
}
