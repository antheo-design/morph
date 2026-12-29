import NativeMaskedView from '@react-native-masked-view/masked-view';
import type { ComponentType, ReactElement, Ref } from 'react';
import { StyleSheet, View, type ViewProps, type ViewStyle } from 'react-native';
import { ringOf } from './look-mask';
import { flatOf } from './skin-box';
import { Lone } from './skin-lone';
import { splitMoving } from './skin-split';

const MaskedView = NativeMaskedView as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

export interface MovingMaskedProps {
  /** the element: `MotionView`, `MovingPressable`, `Animated.Text` */
  of: ComponentType<any>;
  /** a box that plays what the style says of how it changes: `Animated.View` */
  box?: ComponentType<any>;
  /** a gradient, or what is drawn as the mask; `ring` for the edge of the element, as thick as its padding */
  mask?: string | ReactElement | false | null;
  style?: object | null | undefined | false | ((state: { pressed: boolean; focused: boolean }) => unknown);
  children?: any;
  ref?: Ref<any>;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

/** The props of Motion, which only one of an element and its box may play. */
const PLAYS = /^(?:initial|animate|exit|variants|transition|custom|inherit|viewport|while[A-Z]\w*|layout\w*|drag\w*|on(?:Animation|Tap|Drag|Viewport|Layout|Update)\w*)$/;

const maskOf = (mask: MovingMaskedProps['mask'], own: any[]): ReactElement =>
  mask === 'ring' ? <View style={[styles.fill, ringOf(flatOf(own))]} /> : mask && typeof mask !== 'string' ? mask : <View style={[styles.fill, mask ? ({ backgroundImage: mask } as ViewStyle) : styles.whole]} />;

/**
 * An element of which only a part is seen, and that moves. The mask goes where the element goes, so it is inside what
 * moves; and what is painted on the element is inside the mask.
 */
export function MovingMasked({ of: Host, box: Box = View, mask, style, children, ref, ...rest }: MovingMaskedProps) {
  const inside = (own: any[], content: any): ReactElement => (
    <MaskedView style={styles.fill} maskElement={maskOf(mask, own)}>
      <Box style={[own, styles.fill]}>{content}</Box>
    </MaskedView>
  );
  const asks = typeof style === 'function';
  return (
    <Host ref={ref} {...rest} style={asks ? (state: { pressed: boolean; focused: boolean }) => splitMoving(style(state)).around : splitMoving(style).around}>
      {asks || typeof children === 'function'
        ? (state: { pressed: boolean; focused: boolean }) => inside(splitMoving(asks ? style(state) : style).own, typeof children === 'function' ? children(state) : children)
        : inside(splitMoving(style).own, children)}
    </Host>
  );
}

export interface MovingWordsProps extends MovingMaskedProps {
  /** what plays all that the words play: they stand inside it, since a Text holds no mask */
  box: ComponentType<any>;
  /** a gradient that shows only where the words are */
  cut?: string | false | null;
  /** the same for what draws a background of pictures, or of several layers */
  cutOf?: ReactElement | false | null;
  /** the element is a Text, and no box with words in it */
  words?: boolean;
  /** the words in it have an outline, which stays what it is */
  lined?: boolean;
}

/** The same for words, and for what is cut out of a gradient. */
export function MovingWords({ of: Host, box: Box, mask, cut, cutOf, words, lined, style, children, ref, ...rest }: MovingWordsProps) {
  const { around, own } = splitMoving(typeof style === 'function' ? style({ pressed: false, focused: false }) : style);
  const named = Object.entries(rest);
  const plays = Object.fromEntries(named.filter(([name]) => PLAYS.test(name)));
  const others = Object.fromEntries(named.filter(([name]) => !PLAYS.test(name)));
  const { id, nativeID, testID, onLayout, ...looks } = others;
  return (
    <Box {...plays} style={around}>
      <MaskedView style={styles.fill} maskElement={cut || cutOf ? <Host {...looks} style={[own, styles.fill]}>{children}</Host> : maskOf(mask, own)}>
        <View style={[styles.fill, cut ? ({ backgroundImage: cut } as ViewStyle) : null]}>
          {cutOf}
          <Host ref={ref} {...others} style={[own, styles.fill, cut || cutOf ? (words ? styles.clear : lined ? null : styles.unseen) : null]}>{lined ? <Lone value>{children}</Lone> : children}</Host>
        </View>
      </MaskedView>
    </Box>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  whole: { backgroundColor: '#000000' },
  clear: { color: 'transparent' },
  unseen: { opacity: 0 },
});
