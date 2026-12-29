import MaskedViewClass from '@react-native-masked-view/masked-view';
import { cloneElement, use, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, unstable_TextAncestorContext as InsideText, View, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';
import { apart } from './look-apart';

// its types are those of an older React Native, which JSX does not take any more
const MaskedView = MaskedViewClass as unknown as ComponentType<ViewProps & { maskElement: ReactElement }>;

export { apart };

/** The one element that is drawn through the mask. */
export type Masked = ReactElement<{ style?: StyleProp<TextStyle>; pointerEvents?: ViewProps['pointerEvents'] }>;

export interface FadedProps {
  /** a gradient as `backgroundImage` takes it: the element shows as far as it covers; undefined for the whole element */
  mask?: string | undefined;
  /** `mask-composite: intersect`: it shows only where every one of several gradients covers */
  all?: boolean;
  /** it shows as an edge as thick as its padding, with nothing inside: `mask-composite: exclude` with the content box */
  ring?: boolean;
  /** a picture asks its style for its size, so it is told that it fills the view that has the size */
  sized?: boolean;
  children: Masked;
}

/** `mask-image`: an element that fades out where a gradient is clear. */
export function Faded({ mask, all, ring, sized, children: box }: FadedProps): ReactNode {
  const { around, inside: own } = apart(box.props.style);
  const inside: TextStyle = { ...own, ...(sized && around.width !== undefined && { width: '100%' }), ...(sized && around.height !== undefined && { height: '100%' }) };
  // what is masked by one gradient is masked again by the next one
  const [first, ...more] = (all && mask?.match(GRADIENTS)) || [mask];
  // the view stays when nothing is masked, so that what is in it keeps its state
  return (
    <MaskedView style={around} pointerEvents={box.props.pointerEvents} maskElement={ring ? <View style={[StyleSheet.absoluteFill, ringOf(own)]} /> : <Cover by={first} />}>
      {more.reduce<ReactElement>((within, one, i) => <MaskedView key={i} style={styles.fills} maskElement={<Cover by={one} />}>{within}</MaskedView>, cloneElement(box, { style: inside }))}
    </MaskedView>
  );
}

const GRADIENTS = /[\w-]+-gradient\((?:[^()]|\([^()]*\))*\)/g;

const RADIUS = /^border\w*Radius$/;

/** An edge around nothing: as thick as the padding of a style, and as round as its corners. */
export function ringOf(style: TextStyle): ViewStyle {
  const { padding, paddingVertical = padding, paddingHorizontal = padding, paddingBlock = paddingVertical, paddingInline = paddingHorizontal } = style;
  const wide = (...said: unknown[]): number => said.find((one) => typeof one === 'number') as number | undefined ?? 0;
  return {
    borderColor: 'black',
    borderTopWidth: wide(style.paddingTop, style.paddingBlockStart, paddingBlock),
    borderBottomWidth: wide(style.paddingBottom, style.paddingBlockEnd, paddingBlock),
    borderStartWidth: wide(style.paddingStart, style.paddingInlineStart, paddingInline),
    borderEndWidth: wide(style.paddingEnd, style.paddingInlineEnd, paddingInline),
    ...(style.paddingLeft === undefined ? {} : { borderLeftWidth: wide(style.paddingLeft) }),
    ...(style.paddingRight === undefined ? {} : { borderRightWidth: wide(style.paddingRight) }),
    ...Object.fromEntries(Object.entries(style).filter(([name]) => RADIUS.test(name))),
  };
}

const Cover = ({ by }: { by: string | undefined }): ReactElement => <View style={[StyleSheet.absoluteFill, by ? { backgroundImage: by } : styles.whole]} />;

export interface GradientTextProps {
  /** a gradient as `backgroundImage` takes it; undefined for words in the colour of their style */
  gradient: string | undefined;
  /** its `backgroundSize` and `backgroundPosition` */
  size?: string;
  position?: string;
  /** the Text */
  children: Masked;
}

/** `background-clip: text`: words that are cut out of a gradient. Inside another Text they keep the colour of their style. */
export function GradientText({ gradient, size, position, children: words }: GradientTextProps): ReactNode {
  const isInText = use(InsideText);
  if (!gradient || isInText) return words;
  const { around, inside } = apart(words.props.style);
  const behind: ViewStyle = { backgroundImage: gradient, ...(size ? { backgroundSize: size } : {}), ...(position ? { backgroundPosition: position } : {}) };
  // the words twice: once to cut with, and once, clear, to give the gradient their size and to be read out
  return (
    <MaskedView style={around} pointerEvents={words.props.pointerEvents} maskElement={<View aria-hidden style={styles.fills}>{cloneElement(words, { style: [inside, styles.cuts], ...NAMELESS })}</View>}>
      <View style={[styles.fills, behind]}>{cloneElement(words, { style: [inside, styles.clear] })}</View>
    </MaskedView>
  );
}

/** What only one of the two may have. */
const NAMELESS = { ref: null, id: undefined, nativeID: undefined, testID: undefined, onPress: undefined };

const styles = StyleSheet.create({
  fills: { flexGrow: 1, flexShrink: 1 },
  whole: { backgroundColor: 'black' },
  cuts: { color: 'black' },
  clear: { color: 'transparent' },
});
