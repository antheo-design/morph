import type { ComponentType, ReactNode } from 'react';
import { Pressable, View, type TextProps } from 'react-native';
import { readOut } from './element-live';
import { pressableProps, viewProps } from './element-props';
import type { ElementAttributes, WithRef } from './element-types';
import { Content } from './text-content';
import type { MovingText } from './text-scope';

export type BoxProps = WithRef<ElementAttributes> & {
  /** the text style of what is inside */
  textStyle?: MovingText;
  /** draws the words when that style moves: the Animated.Text of Reanimated */
  wordsAs?: ComponentType<TextProps>;
  /** its children stand in a row, each an item of its own */
  row?: boolean;
};

/**
 * A box that is handed attributes it does not know beforehand (`<div {...props}>`). It is a View, and a Pressable when a
 * click handler is among them; text among its children gets the Text it needs.
 */
export function Box({ ref, children, textStyle, wordsAs, row, ...props }: BoxProps): ReactNode {
  const content = <Content style={textStyle} as={wordsAs} row={row}>{children}</Content>;
  if (!('onClick' in props || 'onDoubleClick' in props || 'onContextMenu' in props || 'onPressIn' in props)) {
    const live = props['aria-live'] ?? (props.role === 'alert' ? 'assertive' : props.role === 'status' || props.role === 'log' ? 'polite' : undefined);
    return <View aria-live={live} {...viewProps(props)} ref={live ? readOut(live, ref) : ref}>{content}</View>;
  }
  // as one element for a screen reader only when it says it is a control: what is inside must stay reachable
  return <Pressable ref={ref} accessible={props.role === 'button' || props.role === 'link'} {...pressableProps(props)}>{content}</Pressable>;
}
