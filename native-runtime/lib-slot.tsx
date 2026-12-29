import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { isAround, isNative, Part, within, type PartProps } from './lib-part';
import { Content } from './text-content';
import { TextScope } from './text-scope';

type Props = Record<string, unknown> & { children?: ReactNode; className?: string };

/** Radix's Slot: what it is given goes to the one element inside it, and its text style to the words in that. */
export function Slot({ children, textStyle, ...props }: Props): ReactNode {
  const all = Children.toArray(children);
  const marked = all.find((child): child is ReactElement<Props> => isValidElement(child) && child.type === Slottable);
  const target = marked ? (marked.props.children as ReactNode) : all.length === 1 ? all[0] : null;
  if (!isValidElement<Props>(target)) return <Content style={textStyle as StyleProp<TextStyle>}>{children}</Content>;
  // the element inside <Slottable> is the one that stays; what stood beside the Slottable moves inside it
  const inside = marked ? all.map((child) => (child === marked ? (within(target).props as Props).children : child)) : [];
  const element = marked ? onIt(target, (one) => cloneElement(one, {}, ...(inside as ReactNode[]))) : target;
  if (isNative(within(element).type)) return <Part {...(props as PartProps)} textStyle={textStyle as PartProps['textStyle']} asChild>{element}</Part>;
  return <TextScope style={textStyle as StyleProp<TextStyle>}>{onIt(element, (one) => cloneElement(one, merged(props, one.props)))}</TextScope>;
}

/** Changes an element, also inside what only stands around it. */
function onIt(element: ReactElement<Props>, change: (element: ReactElement<Props>) => ReactElement<Props>): ReactElement<Props> {
  return isAround(element.type) ? cloneElement(element, undefined, onIt(element.props.children as ReactElement<Props>, change)) : change(element);
}

/** Marks which of a Slot's children is the element that takes its props. Without a Slot around it, its words are words. */
export function Slottable({ children }: { children?: ReactNode }): ReactNode {
  return <Content>{children}</Content>;
}

export const Root = Slot;

/** The Slot's props with the child's own over them; handlers both run, the child's first, and styles add up. */
function merged(slot: Props, child: Props): Props {
  const out: Props = { ...slot };
  for (const [name, value] of Object.entries(child)) {
    if (name === 'children') continue;
    const under = slot[name];
    if (/^on[A-Z]/.test(name) && typeof under === 'function' && typeof value === 'function') {
      out[name] = (...args: unknown[]) => {
        (value as (...a: unknown[]) => void)(...args);
        (under as (...a: unknown[]) => void)(...args);
      };
    } else if (name === 'style' && under !== undefined) out[name] = typeof value === 'function' ? (state: unknown) => [under, (value as (s: unknown) => unknown)(state)] : [under, value];
    else if (value !== undefined) out[name] = value;
  }
  return out;
}
