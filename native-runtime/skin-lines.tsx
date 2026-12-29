import { Children, cloneElement, isValidElement, useState, type ComponentType, type ReactElement, type ReactNode, type Ref } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type TextLayoutEvent, type ViewStyle } from 'react-native';
import { flatOf } from './skin-box';
import { splitMoving } from './skin-split';

type Line = TextLayoutEvent['nativeEvent']['lines'][number];
type Flat = Record<string, any>;

export interface PerLineProps {
  /** the element: a box with one Text in it, or that Text itself */
  of: ComponentType<any>;
  /** it is the Text itself */
  words?: boolean;
  /** what plays the moves of what is painted: `Animated.View` */
  box?: ComponentType<any>;
  /** its lines share one now */
  off?: boolean;
  style?: any;
  children?: any;
  ref?: Ref<any>;
  onTextLayout?: ((event: any) => void) | null;
  onLayout?: ((event: LayoutChangeEvent) => void) | null;
  [prop: string]: any;
}

/** What each line of the words has for itself. */
const PAINTED = /^(?:background|border(?!Curve|Spacing|Collapse)|boxShadow$|experimental_)/;
/** What says how that changes. */
const MOVES = /^(?:transition|animation)/;
const SIZED = /^(?:padding|border.*Width$)/;

const isSame = (a: readonly Line[], b: readonly Line[]): boolean => a.length === b.length && a.every((line, i) => (['x', 'y', 'width', 'height'] as const).every((name) => line[name] === b[i]?.[name]));

const pick = (flat: Flat, wanted: (name: string) => boolean): Flat => Object.fromEntries(Object.entries(flat).filter(([name]) => wanted(name)));

function sideOf(flat: Flat, side: 'Top' | 'Right' | 'Bottom' | 'Left'): { edge: number; room: number } {
  const along = side === 'Top' || side === 'Bottom' ? 'Vertical' : 'Horizontal';
  const number = (value: unknown): number => (typeof value === 'number' ? value : 0);
  return { edge: number(flat[`border${side}Width`] ?? flat.borderWidth), room: number(flat[`padding${side}`] ?? flat[`padding${along}`] ?? flat.padding) };
}

/**
 * Words whose background, border and padding are those of each of their lines (`box-decoration-break: clone`). As long as
 * they stand in one line the element is what it is; the phone says where the lines are once there are more.
 */
export function PerLine({ of: Host, words, box: Box = View, off, style, children, ref, onTextLayout, onLayout, ...rest }: PerLineProps): ReactElement {
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const hear = (event: TextLayoutEvent, told: PerLineProps['onTextLayout']): void => {
    const { lines: now } = event.nativeEvent;
    setLines((was) => (isSame(was, now) ? was : now));
    told?.(event);
  };
  const place = ({ nativeEvent: { layout } }: LayoutChangeEvent): void => setAt((was) => (was.x === layout.x && was.y === layout.y ? was : { x: layout.x, y: layout.y }));

  const flat = flatOf(style);
  const [top, right, bottom, left] = [sideOf(flat, 'Top'), sideOf(flat, 'Right'), sideOf(flat, 'Bottom'), sideOf(flat, 'Left')];
  const isSplit = !off && lines.length > 1;
  const painted = isSplit ? pick(flat, (name) => PAINTED.test(name) || MOVES.test(name)) : null;
  const boxes = isSplit
    ? lines.map((line, i) => (
        <Box
          key={i}
          pointerEvents="none"
          style={[painted, { position: 'absolute', left: at.x + line.x - left.room - 2 * left.edge, top: at.y + line.y - top.room - 2 * top.edge, width: line.width + left.room + right.room + left.edge + right.edge, height: line.height + top.room + bottom.room + top.edge + bottom.edge } satisfies ViewStyle]}
        />
      ))
    : null;

  if (words) {
    // the box of a Text is one for all its lines, so what each line has stands beside it
    const { around, own } = splitMoving(style);
    const inner = flatOf(own);
    return (
      <Box style={[around, pick(inner, (name) => SIZED.test(name)), isSplit ? null : pick(inner, (name) => PAINTED.test(name) || MOVES.test(name)), isSplit && styles.clear]} onLayout={onLayout}>
        {boxes}
        <Host ref={ref} {...rest} onLayout={place} onTextLayout={(event: TextLayoutEvent) => hear(event, onTextLayout)} style={pick(inner, (name) => !PAINTED.test(name) && !SIZED.test(name))}>
          {children}
        </Host>
      </Box>
    );
  }
  const only = Children.toArray(children as ReactNode).find((one): one is ReactElement<Flat> => isValidElement(one));
  const text = only && cloneElement(only, { onLayout: (event: LayoutChangeEvent) => (place(event), only.props.onLayout?.(event)), onTextLayout: (event: TextLayoutEvent) => hear(event, only.props.onTextLayout) });
  return (
    <Host ref={ref} {...rest} onLayout={onLayout} style={isSplit ? [pick(flat, (name) => !PAINTED.test(name) || SIZED.test(name)), styles.clear] : style}>
      {boxes}
      {text ?? children}
    </Host>
  );
}

const styles = StyleSheet.create({ clear: { borderColor: 'transparent' } });
