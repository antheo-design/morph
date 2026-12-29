import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ScrollView, StyleSheet, View, type HostInstance, type ScrollViewProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { viewProps } from './element-props';
import { cell, kin, MARK } from './look-cell';
import { listed, type Listed } from './look-items';
import { AskAgain } from './look-place';
import type { ElementAttributes } from './element-types';
import { Content } from './text-content';
import { ScopedText } from './text-scope';

export interface ListProps extends ElementAttributes, Pick<ScrollViewProps, 'horizontal' | 'showsVerticalScrollIndicator' | 'showsHorizontalScrollIndicator'> {
  ref?: Ref<HostInstance>;
  marker: 'disc' | 'decimal';
  /** the number of the first item */
  start?: number;
  /** the text style of what is inside, markers too */
  textStyle?: StyleProp<TextStyle>;
  /** what the markers have of their own (`::marker`) */
  markerStyle?: StyleProp<TextStyle>;
  /** its items scroll in it; `scrolledStyle` lays them out, `style` is its frame then */
  scrolls?: boolean;
  scrolledStyle?: StyleProp<ViewStyle>;
}

/** The items that draw nothing now, by their keys: a component says that only on the screen, and it gets no marker then. */
function useEmpty(items: readonly Listed[]): { empty: ReadonlySet<string>; held: (key: string) => (node: HostInstance | null) => void; look: () => void } {
  const [empty, setEmpty] = useState<ReadonlySet<string>>(NONE);
  const boxes = useRef(new Map<string, HostInstance>()).current;
  const refs = useRef(new Map<string, (node: HostInstance | null) => void>()).current;
  const look = useCallback((): void => {
    const now = new Set([...boxes].flatMap(([key, box]) => (kin(box, 'childElementCount') === 0 ? [key] : [])));
    setEmpty((before) => (before.size === now.size && [...now].every((key) => before.has(key)) ? before : now));
  }, [boxes]);
  useLayoutEffect(look, [look, items]);
  const held = (key: string): ((node: HostInstance | null) => void) => {
    let ref = refs.get(key);
    if (!ref) refs.set(key, (ref = (node) => {
      cell(node);
      if (node) boxes.set(key, node);
      else {
        boxes.delete(key);
        refs.delete(key);
      }
    }));
    return ref;
  };
  return { empty, held, look };
}

const NONE: ReadonlySet<string> = new Set();

/** A `<ul>` or an `<ol>` with its markers: a dot or a number before each item, and the item's lines beside it. */
export function List({ ref, marker, start = 1, textStyle, markerStyle, scrolls, scrolledStyle, horizontal, showsVerticalScrollIndicator, showsHorizontalScrollIndicator, children, ...props }: ListProps): ReactNode {
  const all = listed(children);
  const { empty, held, look } = useEmpty(all);
  let number = start;
  const items = <AskAgain>{all.map(({ key, node }) => (
    <View key={key} ref={cell} style={[styles.item, empty.has(key) && styles.empty]}>
      {!empty.has(key) && <ScopedText nativeID={MARK} style={[styles.marker, textStyle, markerStyle]}>{marker === 'disc' ? '\u2022' : `${number++}.`}</ScopedText>}
      <View ref={held(key)} onLayout={look} style={styles.content}><Content style={textStyle}>{node}</Content></View>
    </View>
  ))}</AskAgain>;
  return (
    <View role="list" {...viewProps(props)} ref={ref}>
      {scrolls ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={scrolledStyle} {...{ horizontal, showsVerticalScrollIndicator, showsHorizontalScrollIndicator }}>{items}</ScrollView> : items}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { position: 'static', flexDirection: 'row' },
  // no gap is left for it, and it is still told when something is drawn in it
  empty: { position: 'absolute' },
  marker: { width: 20 },
  // as high as what is in it, so that a change of that is heard
  content: { position: 'static', flex: 1, alignSelf: 'flex-start' },
});
