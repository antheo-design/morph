import { use, useState, type ComponentType, type ReactElement, type Ref } from 'react';
import { StyleSheet, useWindowDimensions, View, type TextLayoutEvent, type TextStyle } from 'react-native';
import Svg, { Text as Letters } from 'react-native-svg';
import { flatOf } from './skin-box';
import { Lone } from './skin-lone';
import { splitMoving } from './skin-split';

type Line = TextLayoutEvent['nativeEvent']['lines'][number];

/** A line around letters, as `-webkit-text-stroke` has it: half of it lies in the letter and half outside. */
export interface Outline {
  width: number | null | undefined;
  color: string | null | undefined;
  /** the letters are filled over it (`paint-order: stroke`) */
  under?: boolean;
}

export interface OutlinedProps {
  /** the element with the words: a Text */
  lettered: ComponentType<any>;
  outline: Outline | null;
  /** what plays the moves of the element: `Animated.View` */
  box?: ComponentType<any>;
  /** works out the style of the words where a component around them says some of it */
  asks?: (style: any) => TextStyle;
  style?: any;
  children?: any;
  ref?: Ref<any>;
  onTextLayout?: ((event: any) => void) | null;
  [prop: string]: any;
}

/** The props of Motion, which its box plays. */
const PLAYS = /^(?:initial|animate|exit|variants|transition|custom|inherit|viewport|while[A-Z]\w*|layout\w*|drag\w*|on(?:Animation|Tap|Drag|Viewport|Layout|Update)\w*)$/;

const said = (style: any): any => style;

const isSame = (a: readonly Line[], b: readonly Line[]): boolean =>
  a.length === b.length && a.every((line, i) => (['text', 'x', 'y', 'ascender'] as const).every((name) => line[name] === b[i]?.[name]));

/** Words with a line around their letters. The phone says where each line of them stands, and the outline is drawn there. */
export function Outlined({ lettered: Words, outline, box, asks = said, style, children, ref, onTextLayout, ...rest }: OutlinedProps): ReactElement {
  const [lines, setLines] = useState<readonly Line[]>([]);
  const isLone = use(Lone);
  const { fontScale } = useWindowDimensions();
  const { around, own } = splitMoving(style);
  const named = Object.entries(rest);
  const plays = box ? Object.fromEntries(named.filter(([name]) => PLAYS.test(name))) : {};
  const Box = box ?? View;
  const letters = flatOf(asks(own));
  const shows = !!outline?.width && !!outline.color;
  const inset = (side: 'Top' | 'Left', along: 'Vertical' | 'Horizontal'): number => [letters[`padding${side}`] ?? letters[`padding${along}`] ?? letters.padding, letters[`border${side}Width`] ?? letters.borderWidth].reduce((sum: number, size) => sum + (typeof size === 'number' ? size : 0), 0);
  // the phone makes text as large as its owner likes it, and a drawing stays what it is
  const scale = rest.allowFontScaling === false ? 1 : fontScale;
  const drawn = shows && lines.length > 0 && (
    <View key="outline" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { top: inset('Top', 'Vertical'), left: inset('Left', 'Horizontal') }]}>
      <Svg width="100%" height="100%" style={styles.open}>
        {lines.map((line, i) => (
          <Letters
            key={i}
            x={line.x}
            y={line.y + line.ascender}
            fill="none"
            stroke={outline.color as string}
            strokeWidth={outline.width as number}
            fontFamily={letters.fontFamily}
            fontSize={(letters.fontSize ?? 14) * scale}
            fontWeight={letters.fontWeight}
            fontStyle={letters.fontStyle}
            letterSpacing={(letters.letterSpacing ?? 0) * scale}
          >
            {line.text.trimEnd()}
          </Letters>
        ))}
      </Svg>
    </View>
  );
  return (
    <Box {...plays} style={around}>
      {outline?.under && drawn}
      <Words
        key="words"
        ref={ref}
        {...(box ? Object.fromEntries(named.filter(([name]) => !PLAYS.test(name))) : rest)}
        onTextLayout={(event: any) => {
          const now = (event as TextLayoutEvent).nativeEvent.lines;
          setLines((was) => (isSame(was, now) ? was : now));
          onTextLayout?.(event);
        }}
        style={[own, styles.fill, isLone && styles.clear]}
      >
        {children}
      </Words>
      {!outline?.under && drawn}
    </Box>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  clear: { color: 'transparent' },
  open: { overflow: 'visible' },
});
