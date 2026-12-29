import type { ComponentType, ReactNode } from 'react';
import { Pressable, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import { press, type PressHandler } from './element-events';
import { viewProps } from './element-props';
import type { ElementAttributes } from './element-types';
import { ScopedIcon } from './text-scope';

export interface IconButtonProps extends Omit<ElementAttributes, 'children' | 'style'> {
  /** the icon */
  as: ComponentType<any>;
  size?: number | string;
  width?: number | string;
  height?: number | string;
  color?: ColorValue;
  fill?: ColorValue;
  stroke?: ColorValue;
  strokeWidth?: number | string;
  absoluteStrokeWidth?: boolean;
  /** the size of the text around it */
  em?: number;
  /** what Phosphor has of its own */
  weight?: string;
  mirrored?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** An icon that hears a press itself (`<X onClick={close} />`). Its whole square takes the finger, not only its lines. */
export function IconButton({ as, size, width, height, color, fill, stroke, strokeWidth, absoluteStrokeWidth, em, weight, mirrored, style, onClick, ...props }: IconButtonProps): ReactNode {
  const look = Object.fromEntries(Object.entries({ size, width, height, color, fill, stroke, strokeWidth, absoluteStrokeWidth, em, weight, mirrored }).filter(([, value]) => value !== undefined));
  return (
    <Pressable {...viewProps(props)} accessible={props['aria-hidden'] === undefined} onPress={press(onClick as PressHandler)} style={[{ alignSelf: 'flex-start' }, style]}>
      <ScopedIcon as={as} {...look} />
    </Pressable>
  );
}
