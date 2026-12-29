import { StyleSheet, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';

type Look = { readonly [property: string]: unknown };
type Said = StyleProp<ViewStyle>;

/** The style the newest version of an element's component gave it, from where React Native's own `getCurrentProps` reads it. */
function saidOf(element: HostInstance): Said {
  const { __internalInstanceHandle: handle } = element as unknown as { __internalInstanceHandle?: { stateNode?: { canonical?: { currentProps?: { style?: Said } } } } };
  return handle?.stateNode?.canonical?.currentProps?.style;
}

const flat = (said: Said): Look => (StyleSheet.flatten(said) as Look | undefined) ?? {};

/** What code has written to an element, each with the style the component gave it at the time. */
const written = new WeakMap<HostInstance, Map<string, { value: unknown; over: Said }>>();

/** Keeps in mind what is written to an element with `setNativeProps`, which nothing can tell afterwards. */
export function keepWritten(element: HostInstance, look: Look): void {
  const now = written.get(element) ?? new Map<string, { value: unknown; over: Said }>();
  written.set(element, now);
  const over = saidOf(element);
  for (const [name, value] of Object.entries(look)) now.set(name, { value, over });
}

/** The style an element has: what was written to it counts until its component says something else than it did then. */
export function lookOf(element: HostInstance): Look {
  const own = flat(saidOf(element));
  const look: { [property: string]: unknown } = { ...own };
  for (const [name, { value, over }] of written.get(element) ?? []) {
    if (flat(over)[name] !== own[name]) continue;
    if (value === null) delete look[name];
    else look[name] = value;
  }
  return look;
}

const texts = new WeakMap<HostInstance, Map<string, string>>();

/** Keeps the words of CSS that are written to an element, for code that asks for them again. */
export function keepTexts(element: HostInstance, said: { readonly [property: string]: unknown }): void {
  const now = texts.get(element) ?? new Map<string, string>();
  texts.set(element, now);
  for (const [name, value] of Object.entries(said)) if (value !== undefined) now.set(name, String(value ?? ''));
}

/** `element.style.transform` of what only code writes: its last word, `''` before it says any. */
export const writtenText = (element: HostInstance | null | undefined, name: string): string => (element && texts.get(element)?.get(name)) ?? '';
