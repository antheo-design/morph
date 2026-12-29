import { cloneElement, useState, type ComponentType, type ReactElement } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

type Flat = Record<string, any>;

export interface SkinProps {
  /** the element that is painted: `View`, `Pressable`, `Animated.View` */
  of: ComponentType<any>;
  /** what is painted between its background and what is in it; it gets the style of the box as `box` */
  under?: ReactElement<any> | false | null;
  /** what is painted cuts itself to the box, and may lie under its border */
  whole?: boolean;
  style?: object | null | undefined | false | ((state: { pressed: boolean; focused: boolean }) => unknown);
  /** as they stood in the element itself, or what makes them from its state: words are in a Text already */
  children?: any;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

/** A style as one object, that of a control as it is when nobody presses it. */
export const flatOf = (style: any): Flat => (StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false, focused: false }) : style) as Flat | undefined) ?? {};

const CORNERS = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'] as const;

/** The corners inside the border of a box, which what fills it has to keep to. */
export function cornersIn(box: Flat): ViewStyle {
  const line = Number(box.borderWidth) || 0;
  const out: Flat = {};
  for (const corner of CORNERS) {
    const radius = box[`border${corner}Radius`] ?? box.borderRadius;
    if (radius != null) out[`border${corner}Radius`] = typeof radius === 'number' ? Math.max(0, radius - line) : radius;
  }
  return out;
}

/** A box with something painted on its background that no style can. */
export function Skin({ of: Host, under, whole = false, children, ...rest }: SkinProps) {
  const box = flatOf(rest.style);
  // the layer has a place of its own also while there is none, so that nothing else is made anew when it comes
  const layer = under ? (
    <View key="skin" pointerEvents="none" style={whole ? StyleSheet.absoluteFill : [styles.layer, cornersIn(box)]}>
      {cloneElement(under, { box })}
    </View>
  ) : null;
  const over = (inside: any): ReactElement => (
    <>
      {layer}
      {inside}
    </>
  );
  return <Host {...rest}>{typeof children === 'function' ? (state: any) => over(children(state)) : over(children)}</Host>;
}

/** Hands on its own size, once it has one. */
export function Measured({ children, style }: { children: (size: { width: number; height: number }) => ReactElement; style?: ViewStyle }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
      onLayout={({ nativeEvent: { layout } }) => setSize((was) => (was && was.width === layout.width && was.height === layout.height ? was : { width: layout.width, height: layout.height }))}
    >
      {size && size.width > 0 && size.height > 0 ? children(size) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});
