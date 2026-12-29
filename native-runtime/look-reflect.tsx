import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';
import { apart } from './look-apart';
import { Faded } from './look-mask';

type Way = 'above' | 'below' | 'left' | 'right';

/** `below 8px linear-gradient(…)`: the side, how far away, and what the picture fades by. Null for none. */
export function reflectionOf(text: string | undefined): { way: Way; gap: number | `${number}%`; fade: string | undefined } | null {
  const [, way, gap = '0', unit = '', fade = ''] = /^\s*(above|below|left|right)(?:\s+(-?[\d.]+)(px|%)?)?\s*(.*)$/s.exec(text ?? '') ?? [];
  if (!way) return null;
  return { way: way as Way, gap: unit === '%' ? `${Number(gap)}%` : Number(gap), fade: /gradient\(/.test(fade) ? fade.trim() : undefined };
}

export interface ReflectedProps {
  /** as `-webkit-box-reflect` has it; undefined for none */
  by: string | undefined;
  children: ReactElement<{ style?: StyleProp<TextStyle>; children?: ReactElement | ReactElement[]; pointerEvents?: ViewProps['pointerEvents'] }>;
}

/** `-webkit-box-reflect`: an element, and beside it the picture of it in a mirror. What is in it is drawn twice. */
export function Reflected({ by, children: box }: ReflectedProps): ReactNode {
  const said = reflectionOf(by);
  if (!said) return box;
  const { way, gap, fade } = said;
  // it stands in the element, so that it goes where that goes; a style that moves says nothing of what the element looks like
  const plain = [box.props.style].flat(Infinity as 1).filter((one) => typeof one !== 'object' || one === null || !('viewDescriptors' in one)) as StyleProp<TextStyle>;
  const { inside } = apart(plain);
  const isAcross = way === 'left' || way === 'right';
  const edge = { above: 'bottom', below: 'top', left: 'right', right: 'left' }[way];
  const place: ViewStyle = { [edge]: '100%', [`margin${edge[0]?.toUpperCase()}${edge.slice(1)}`]: gap, ...(isAcross ? { top: 0, transform: [{ scaleX: -1 }] } : { left: 0, transform: [{ scaleY: -1 }] }) };
  const picture = <View style={[inside, styles.whole]}>{box.props.children}</View>;
  return cloneElement(box, undefined, box.props.children, (
    <View key="reflection" aria-hidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={[styles.beside, place]}>
      {fade ? <Faded mask={fade}>{picture}</Faded> : picture}
    </View>
  ));
}
Reflected.isAround = true;

const styles = StyleSheet.create({
  beside: { position: 'absolute', width: '100%', height: '100%' },
  whole: { width: '100%', height: '100%' },
});
