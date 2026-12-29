import type { ComponentType, ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Content } from './text-content';

export interface MissingProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  [prop: string]: unknown;
}

/** Stands where a component of a web library stood that has nothing to take its place: what was inside it still shows. */
export function Missing({ children, style }: MissingProps): ReactNode {
  return (
    <View style={style}>
      <Content>{typeof children === 'function' ? null : children}</Content>
    </View>
  );
}

/** The same for a library that is loaded when it is needed (`import('recharts')`): every component of it is the stand-in. */
export function missingModule(): Promise<{ default: ComponentType<MissingProps>; [name: string]: ComponentType<MissingProps> }> {
  // a promise asks what it is given for `then`, which would never settle it
  return Promise.resolve(new Proxy({ default: Missing }, { get: (own, name) => (name === 'then' ? undefined : (Reflect.get(own, name) ?? Missing)) }));
}
