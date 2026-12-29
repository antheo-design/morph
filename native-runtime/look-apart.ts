import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

const STANDS = /^(?:position|top|right|bottom|left|start|end|inset\w*|margin\w*|flex|flexGrow|flexShrink|flexBasis|alignSelf|zIndex|display|transform|transformOrigin)$/;
/** what stands between the size of a box and the size of what is in it */
const EDGE = /^(?:padding|border\w*Width$)/;
const SIZE = /^(?:(?:min|max)?(?:[wW]idth|[hH]eight)|aspectRatio)$/;

/**
 * The style of an element as two: where it stands and how large it is, for the masked view that takes its place, and
 * what it looks like, for the element itself, which then fills that view.
 */
export function apart(style: StyleProp<TextStyle>): { around: ViewStyle; inside: TextStyle } {
  const own = StyleSheet.flatten(style) ?? {};
  // a size without the padding is only known to the box that has the padding
  const isOuter = own.boxSizing !== 'content-box' || !Object.entries(own).some(([name, value]) => EDGE.test(name) && value);
  const goes = (name: string): boolean => STANDS.test(name) || (isOuter && SIZE.test(name));
  const part = (wanted: boolean): TextStyle => Object.fromEntries(Object.entries(own).filter(([name]) => goes(name) === wanted));
  const { pointerEvents } = own;
  return {
    around: { ...(isOuter || own.width === undefined ? {} : { alignSelf: 'flex-start' }), ...(part(true) as ViewStyle), ...(pointerEvents ? { pointerEvents } : {}) },
    inside: { ...part(false), ...(isOuter ? { flexGrow: 1, flexShrink: 1 } : {}) },
  };
}
