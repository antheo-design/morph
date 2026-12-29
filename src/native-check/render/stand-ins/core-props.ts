import type { Phone, PressHandlers } from '../phone.js';
import { propTable, type PropKind } from '../prop-kinds.js';
import type { Props } from '../react.js';

type Handler = ((event: object) => unknown) | undefined;

/** Where React Native declares each component's props. */
const PROPS = {
  View: ['Components/View/ViewPropTypes', 'ViewProps'],
  Text: ['Text/TextProps', 'TextProps'],
  Pressable: ['Components/Pressable/Pressable', 'PressableProps'],
  TextInput: ['Components/TextInput/TextInput.flow', 'TextInputProps'],
  Image: ['Image/ImageProps', 'ImageProps'],
  ImageBackground: ['Image/ImageProps', 'ImageBackgroundProps'],
  ScrollView: ['Components/ScrollView/ScrollView', 'ScrollViewProps'],
  Switch: ['Components/Switch/Switch', 'SwitchProps'],
  ActivityIndicator: ['Components/ActivityIndicator/ActivityIndicator', 'ActivityIndicatorProps'],
  Modal: ['Modal/Modal', 'ModalProps'],
} as const;

/** The props of a core component, from the types of the React Native the phone runs. */
export const coreTable = (phone: Phone, name: keyof typeof PROPS): ReadonlyMap<string, PropKind> => propTable(phone.root, `Libraries/${PROPS[name][0]}.d.ts`, PROPS[name][1]);

/** How long a finger rests before React Native calls it a long press. */
export const LONG_PRESS = 500;

/** What a press does, from the props every pressable shares. Null when it reacts to nothing. */
export function pressOf(props: Props, extra: Partial<PressHandlers> = {}): PressHandlers | undefined {
  const handlers = { press: props['onPress'] as Handler, down: props['onPressIn'] as Handler, up: props['onPressOut'] as Handler, long: props['onLongPress'] as Handler, ...extra };
  if (!Object.values(handlers).some((h) => typeof h === 'function')) return undefined;
  return { ...handlers, disabled: props['disabled'] === true, longAfter: handlers.long ? (typeof props['delayLongPress'] === 'number' ? props['delayLongPress'] : LONG_PRESS) : null };
}
