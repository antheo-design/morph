import { cloneElement, type ComponentType, type ReactElement } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { createAnimatedComponent } from 'react-native-reanimated';
import { isAround } from './lib-part';

export type Given = { [name: string]: any };

const moving = new Map<unknown, ComponentType<any>>();
function animated(type: unknown): ComponentType<any> {
  let made = moving.get(type);
  if (!made) moving.set(type, (made = createAnimatedComponent(type as ComponentType<any>)));
  return made;
}

/** An element with a style and props of ours over its own, through whatever only stands around it. */
export function over(element: ReactElement<Given>, props: Given, style: unknown, isMoved = true): ReactElement<Given> {
  if (isAround(element.type)) return cloneElement(element, undefined, over(element.props['children'] as ReactElement<Given>, props, style, isMoved));
  const own = element.props['style'] as unknown;
  const worn = typeof own === 'function' ? (own as (state: { pressed: boolean }) => unknown)({ pressed: false }) : own;
  const all: Given = { ...element.props, ...props, style: [worn, isMoved && unhurried(worn as StyleProp<ViewStyle>), style] };
  for (const name of ['onLayout', 'onTouchStart', 'onTouchEnd']) {
    const [theirs, ours] = [element.props[name], props[name]];
    if (theirs && ours) all[name] = (event: unknown): void => {
      theirs(event);
      ours(event);
    };
  }
  const { children, ref, ...rest } = all;
  const Host = isMoved ? animated(element.type) : (element.type as ComponentType<any>);
  return <Host key={element.key} {...rest} ref={ref}>{children}</Host>;
}

/** What moves here is placed at each frame, so a transition of the author's leaves those properties alone. */
function unhurried(style: StyleProp<ViewStyle>): Given | null {
  const flat = (StyleSheet.flatten(style) ?? {}) as Given;
  const named = flat['transitionProperty'] as string | string[] | undefined;
  if (named === undefined) return null;
  const names = [named].flat().flatMap((one) => (one === 'all' ? ['all'] : [one]));
  const kept = names.flatMap((name, i) => (/^(?:transform|opacity|zIndex|all)$/.test(name) ? [] : [i]));
  if (kept.length === names.length) return null;
  const lists = Object.entries(flat).filter(([name, value]) => name.startsWith('transition') && Array.isArray(value));
  return kept.length ? Object.fromEntries(lists.map(([name, value]) => [name, kept.map((i) => (value as unknown[])[i % (value as unknown[]).length])])) : { transitionProperty: 'none', transitionDuration: 0, transitionDelay: 0 };
}
