import { useEffect, useMemo, useRef, type ComponentType, type ReactNode, type Ref } from 'react';
import { Pressable, type HostInstance, type TextProps } from 'react-native';
import { press } from './element-events';
import { pressableProps } from './element-props';
import type { ElementAttributes } from './element-types';
import { addLabel, LabelAround, pressLabel } from './form-scope';
import { Content, textOf } from './text-content';
import type { MovingText } from './text-scope';

export interface LabelAttributes extends ElementAttributes {
  htmlFor?: string;
}

export interface LabelProps extends LabelAttributes {
  ref?: Ref<HostInstance>;
  /** the text style of what is inside */
  textStyle?: MovingText;
  /** draws the words when that style moves: the Animated.Text of Reanimated */
  wordsAs?: ComponentType<TextProps>;
  row?: boolean;
}

/** A `<label>` around its control, or one that names it with `htmlFor`: a press on it is a press on the control. */
export function Label({ ref, htmlFor, onClick, children, textStyle, wordsAs, row, ...props }: LabelProps): ReactNode {
  const inside = useRef<(() => void)[]>([]);
  const text = textOf(children);
  const around = useMemo(
    () => ({
      text,
      add(control: () => void) {
        inside.current.push(control);
        return () => void (inside.current = inside.current.filter((other) => other !== control));
      },
    }),
    [text],
  );
  useEffect(() => (htmlFor === undefined || !text ? undefined : addLabel(htmlFor, text)), [htmlFor, text]);
  const activate = (): void => (htmlFor === undefined ? inside.current[0]?.() : pressLabel(htmlFor)());
  return (
    // the control inside is what a screen reader stops at, named by this text
    <Pressable ref={ref} accessible={false} {...pressableProps(props)} onPress={press(onClick, activate)}>
      <LabelAround value={around}><Content style={textStyle} as={wordsAs} row={row}>{children}</Content></LabelAround>
    </Pressable>
  );
}
