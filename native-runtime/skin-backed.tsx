import { cloneElement, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { flatOf } from './skin-box';
import { splitStyle } from './skin-split';

export interface BackedProps {
  /** what scrolls */
  scroll: ComponentType<any>;
  /** what is painted behind it; it gets the style of the box as `box` */
  behind?: ReactElement<any> | false | null;
  style?: StyleProp<ViewStyle>;
  /** as they stood in the element itself: words are in a Text already */
  children?: any;
  [prop: string]: any;
}

/**
 * Something that scrolls, over a background that no style can paint. What is put into a ScrollView goes along with its
 * content, and a background of CSS stays, so it lies in a box around the ScrollView, which takes its place.
 */
export function Backed({ scroll: Scroll, behind, style, ...rest }: BackedProps): ReactNode {
  const { around, own } = splitStyle(style);
  const { backgroundColor, ...inner } = own as ViewStyle;
  return (
    <View style={[styles.box, around, { backgroundColor }, cornersOf(inner)]}>
      {behind ? (
        <View key="behind" pointerEvents="none" style={StyleSheet.absoluteFill}>
          {cloneElement(behind, { box: flatOf(style) })}
        </View>
      ) : null}
      <Scroll key="scroll" {...rest} style={inner} />
    </View>
  );
}

const cornersOf = (style: ViewStyle): ViewStyle => Object.fromEntries(Object.entries(style).filter(([name]) => /Radius$/.test(name)));

const styles = StyleSheet.create({
  // what a ScrollView does where its style says nothing
  box: { flexGrow: 1, flexShrink: 1 },
});
