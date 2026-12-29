import NativeMaskedView from '@react-native-masked-view/masked-view';
import type { ComponentType, ReactElement } from 'react';
import { StyleSheet, View, type ViewProps, type ViewStyle } from 'react-native';
import { Skin, type SkinProps } from './skin-box';
import { Lone } from './skin-lone';
import { splitStyle, withStyle } from './skin-split';

/** The package types it as a class that newer types of React do not take for a component. */
const MaskedView = NativeMaskedView as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

export interface MaskedProps extends SkinProps {
  /** what is seen of the element: a gradient by how clear it is, or a shape; all of it when there is none */
  mask?: string | ReactElement | false | null;
  /** a gradient that shows only where its words are */
  cut?: string | false | null;
  /** the same for what draws a background of pictures, or of several layers */
  cutOf?: ReactElement | false | null;
  /** the element is a Text */
  words?: boolean;
  /** the words in it have an outline, which stays what it is */
  lined?: boolean;
}

/** An element of which only a part is seen, or whose words are cut out of a gradient. */
export function Masked({ of, mask, cut, cutOf, words, lined, style, children, ref, ...rest }: MaskedProps) {
  const { around, own } = splitStyle(style);
  if (cut || cutOf) {
    // the words stand there twice: once to cut, and once, clear, for their size, for touches and to be read out
    const { id, nativeID, testID, onLayout, ...looks } = rest;
    return (
      <MaskedView style={around} maskElement={<Skin of={of} {...looks} style={withStyle(own, styles.fill)}>{children}</Skin>}>
        <View style={[styles.fill, cut ? ({ backgroundImage: cut } as ViewStyle) : null]}>
          {cutOf}
          <Skin of={of} ref={ref} {...rest} style={withStyle(own, styles.fill, words ? styles.clear : lined ? null : styles.unseen)}>{lined ? <Lone value>{children}</Lone> : children}</Skin>
        </View>
      </MaskedView>
    );
  }
  return (
    <MaskedView style={around} maskElement={mask && typeof mask !== 'string' ? mask : <View style={[styles.fill, mask ? ({ backgroundImage: mask } as ViewStyle) : styles.whole]} />}>
      <Skin of={of} ref={ref} {...rest} style={withStyle(own, styles.fill)}>{children}</Skin>
    </MaskedView>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  whole: { backgroundColor: '#000000' },
  clear: { color: 'transparent' },
  unseen: { opacity: 0 },
});
