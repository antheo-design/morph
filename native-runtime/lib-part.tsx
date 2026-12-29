import { Children, cloneElement, isValidElement, type ComponentType, type ReactElement, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type HostInstance, type LayoutChangeEvent, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { isAround, within } from './element-around';
import { holdPress, press, type PressEvent, type PressHandler } from './element-events';
import { accessibility, given, viewProps } from './element-props';
import type { ElementAttributes } from './element-types';
import { attributesOf, IDLE, useTold, type HearState, type PartState } from './lib-state';
import { Content } from './text-content';
import { ScopedText, TextScope, textOf } from './text-scope';

/** A style, or one that depends on the state of the part (`data-[state=open]:…` on the web), or a list of both: the part's own and its caller's. */
export type ByState<Style> = StyleProp<Style> | ((state: PartState) => ByState<Style>) | readonly ByState<Style>[];

/** A style, with what Reanimated reads in it when it goes from one value to the next (`transitionProperty`). */
export type Moved<Style> = Style & { [property in `transition${'Property' | 'Duration' | 'Delay' | 'TimingFunction'}` | `animation${'Name' | 'Duration' | 'Delay' | 'TimingFunction' | 'IterationCount' | 'Direction' | 'FillMode' | 'PlayState'}`]?: unknown };

/** What draws a part whose style moves: Reanimated's own of each. Only a file that has such a part imports them. */
export interface Movers {
  View: ComponentType<any>;
  Pressable: ComponentType<any>;
  Text: ComponentType<TextProps>;
}

/** What a part of a library's component takes, by the names the web library has. */
export interface PartProps extends Omit<ElementAttributes, 'style' | 'children'> {
  children?: ReactNode;
  style?: ByState<Moved<ViewStyle | TextStyle>>;
  textStyle?: ByState<Moved<TextStyle>>;
  /** draws the part, when its style moves */
  moving?: Movers;
  asChild?: boolean;
  accessible?: boolean;
  disabled?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
  ref?: Ref<HostInstance>;
  /** hears what the part is in, when the styles of other elements ask for it */
  onState?: HearState;
}

export interface OwnProps extends PartProps {
  /** what the part is in just now */
  state?: Partial<PartState>;
  /** what a press does, unless the author's handler prevents it */
  act?: PressHandler;
  /** what a long press does */
  hold?: () => void;
  /** the style the part has by itself, under the author's */
  base?: ViewStyle;
}

export function resolved<Style = TextStyle>(style: ByState<NoInfer<Style>> | undefined, state: PartState): StyleProp<Style> {
  if (typeof style === 'function') return resolved((style as (state: PartState) => ByState<Style>)(state), state);
  if (Array.isArray(style)) return (style as readonly ByState<Style>[]).map((one) => resolved(one, state)) as StyleProp<Style>;
  return style as StyleProp<Style>;
}

const asksState = (style: unknown): boolean => typeof style === 'function' || (Array.isArray(style) && style.some(asksState));

/** What a style that is handed to a part says about the text in it, in the state the part is in. */
export function textOfPart(style: ByState<Moved<ViewStyle | TextStyle>> | undefined): ByState<Moved<TextStyle>> {
  return asksState(style) ? (state) => textOf(resolved<TextStyle>(style as ByState<TextStyle>, state)) : textOf(style as StyleProp<TextStyle>);
}

const STILL = { View, Pressable };

/** A View, or a Pressable when something hears a press. With `asChild` it gives its props to the element inside instead. */
export function Part({ state, act, hold, base, children, style, textStyle, asChild, disabled, onClick, onContextMenu, onLayout, onPressIn, onPressOut, onState, ref, hidden, moving, ...props }: OwnProps): ReactNode {
  const now: PartState = { ...IDLE, ...state, disabled: !!(disabled || state?.disabled) };
  useTold(onState, now);
  const box = (pressed: boolean): StyleProp<ViewStyle> => [base, resolved(style, { ...now, pressed }) as StyleProp<ViewStyle>, hidden ? { display: 'none' } : null];
  const pressed = !!(act || hold || onClick || onContextMenu) && !now.disabled;
  if (asChild && isValidElement(children)) {
    const element = Children.only(children) as ReactElement<Theirs>;
    // a component of the project hears events by their names on the web, a view of React Native by its own
    const events = isNative(within(element).type) ? viewProps(props) : { ...accessibility(props), ...attributesOf({ ...state, disabled: now.disabled }), ...said(props), ...heard(props), ...given({ id: props.id }) };
    const own = { ...events, ...given({ accessible: props.accessible, disabled: disabled || undefined, onLayout, onPressIn, onPressOut, ref }), style: box(false) };
    return <TextScope style={resolved(textStyle, now)}>{slotted(element, own, pressed ? { onClick, act, hold: hold ?? (onContextMenu && (() => undefined)), onContextMenu } : null)}</TextScope>;
  }
  const words = resolved(textStyle, now);
  const content = <Content style={words} as={moving && 'transitionProperty' in (StyleSheet.flatten(words) ?? {}) ? moving.Text : undefined}>{children}</Content>;
  const { View: Box, Pressable: Press } = moving ?? STILL;
  const shared = { ...viewProps(props), ...given({ accessible: props.accessible, onLayout }), ref };
  if (!(act || hold || onClick || onContextMenu)) return <Box {...shared} style={box(false)}>{content}</Box>;
  return (
    <Press
      {...shared}
      accessible={props.accessible ?? true}
      disabled={now.disabled}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      onPress={press(onClick, act)}
      onLongPress={onContextMenu ? holdPress(onContextMenu) : hold}
      style={asksState(style) ? ({ pressed: down }: { pressed: boolean }) => box(down) : box(false)}
    >
      {content}
    </Press>
  );
}

/** A view of React Native, which hears events by other names than a component written for the web. */
export const isNative = (type: unknown): boolean => type === Pressable || type === Text || type === ScopedText || type === View;

export { isAround, within };

/** The handlers among some props. */
const heard = (props: object): Record<string, unknown> => Object.fromEntries(Object.entries(props).filter(([name, value]) => /^on[A-Z]/.test(name) && value !== undefined));

/** The attributes of a page among them, which a component of the project may ask for. */
const said = (props: object): Record<string, unknown> => Object.fromEntries(Object.entries(props).filter(([name, value]) => name.startsWith('data-') && value !== undefined));

interface Presses {
  onClick?: PressHandler;
  act?: PressHandler;
  hold?: () => void;
  onContextMenu?: PressHandler;
}

interface Theirs {
  style?: unknown;
  ref?: Ref<unknown>;
  onClick?: PressHandler;
  onPress?: (event: GestureResponderEvent) => void;
  onLongPress?: (event: GestureResponderEvent) => void;
}

/**
 * The child with the part's props on it, as Radix's Slot does: both handlers run, the child's own style wins. A React
 * Native element hears `onPress`; a component of the project keeps React's `onClick`.
 */
function slotted(element: ReactElement<Theirs>, props: Record<string, unknown>, presses: Presses | null): ReactElement {
  if (isAround(element.type)) return cloneElement(element, undefined, slotted((element.props as { children: ReactElement<Theirs> }).children, props, presses));
  const theirs = element.props;
  const merged: Record<string, unknown> = { ...props, style: both(props.style, theirs.style) };
  if (props.ref && theirs.ref) merged.ref = joined(theirs.ref, props.ref as Ref<unknown>);
  for (const [name, own] of Object.entries(props)) {
    const their = (theirs as Record<string, unknown>)[name];
    if (/^on[A-Z]/.test(name) && typeof own === 'function' && typeof their === 'function') merged[name] = (...given: unknown[]): void => {
      their(...given);
      own(...given);
    };
  }
  if (presses) {
    const { onClick, act, hold, onContextMenu } = presses;
    const long = onContextMenu ? holdPress(onContextMenu) : hold;
    const click = (event: PressEvent): void => {
      theirs.onClick?.(event);
      onClick?.(event);
      if (!event.defaultPrevented) act?.(event);
    };
    const native = (event: GestureResponderEvent): void => {
      theirs.onPress?.(event);
      press((web) => {
        theirs.onClick?.(web);
        onClick?.(web);
      }, act)(event);
    };
    if (!isNative(element.type)) merged.onClick = click;
    merged.onPress = native;
    if (long) merged.onLongPress = long;
  }
  return cloneElement(element, merged as Theirs);
}

/** Two styles as one, the second over the first, also when one of them is a function of a press. */
function both(under: unknown, over: unknown): unknown {
  if (over === undefined) return under;
  if (typeof over === 'function') return (state: unknown) => [under, (over as (state: unknown) => unknown)(state)];
  return [under, over];
}

export function joined(first: Ref<any> | undefined, second: Ref<any> | undefined): Ref<any> {
  return (node: unknown) => {
    for (const ref of [first, second]) {
      if (typeof ref === 'function') ref(node);
      else if (ref) (ref as { current: unknown }).current = node;
    }
  };
}
