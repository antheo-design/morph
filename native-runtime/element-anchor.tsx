import type { ComponentType, ReactNode } from 'react';
import { Pressable, type TextProps } from 'react-native';
import { linkProps } from './element-link';
import type { LinkAttributes, WithRef } from './element-types';
import { Content } from './text-content';
import type { MovingText } from './text-scope';

export type AnchorProps = WithRef<LinkAttributes> & {
  /** the text style of what is inside */
  textStyle?: MovingText;
  /** draws the words when that style moves: the Animated.Text of Reanimated */
  wordsAs?: ComponentType<TextProps>;
  /** its children stand in a row, each an item of its own */
  row?: boolean;
};

/** A link whose content comes with the attributes it is handed (`<a {...props} />`): text among it gets the Text it needs. */
export function Anchor({ ref, children, textStyle, wordsAs, row, ...props }: AnchorProps): ReactNode {
  return <Pressable ref={ref} {...linkProps(props)}><Content style={textStyle} as={wordsAs} row={row}>{children}</Content></Pressable>;
}
