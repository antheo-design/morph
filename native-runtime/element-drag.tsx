import { cloneElement, useCallback, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react';
import { StyleSheet, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { DragData, type DragAttributes } from './element-drag-data';
import { NO_KEYS, syntheticEvent, withFields } from './element-events';
import { attach } from './element-ref';

interface Point {
  readonly x: number;
  readonly y: number;
}
type Box = ReturnType<HostInstance['getBoundingClientRect']>;
type Told = Exclude<keyof DragAttributes, 'draggable'>;

/** What the finger holds. */
interface Drag {
  readonly source: HostInstance;
  /** where the element was before it went with the finger */
  readonly box: Box;
  readonly data: DragData;
  over: HostInstance | null;
  /** the element under the finger takes it: its `dragover` was prevented */
  isTaken: boolean;
}

/** The elements on the screen that have a handler of a drag, with what they were last given. */
const listening = new Map<HostInstance, RefObject<DragAttributes>>();

/** Tells an element and those around it, from the inside out, until one stops it. True when one of them prevented it. */
function tell(name: Told, target: HostInstance, { data }: Pick<Drag, 'data'>, { x, y }: Point, relatedTarget: HostInstance | null = null): boolean {
  const event = syntheticEvent(name.slice(2).toLowerCase(), target, null);
  const place = { clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y };
  for (let node: HostInstance | null = target; node && !event.isPropagationStopped(); node = node.parentNode as HostInstance | null) {
    listening.get(node)?.current[name]?.(withFields(event, { ...place, ...NO_KEYS, dataTransfer: data, relatedTarget, currentTarget: node }));
  }
  return event.defaultPrevented;
}

const holds = ({ left, top, right, bottom }: Box, { x, y }: Point): boolean => x >= left && x < right && y >= top && y < bottom;

/** The innermost element under the finger that hears of something dragged over it. What is dragged stays where it was. */
function under(at: Point, { source, box }: Drag): HostInstance | null {
  let found: HostInstance | null = null;
  for (const [node, { current: on }] of listening) {
    if (!on.onDragEnter && !on.onDragOver && !on.onDragLeave && !on.onDrop) continue;
    if (node !== source && source.contains(node)) continue;
    if (holds(node === source ? box : node.getBoundingClientRect(), at) && !(found && node.contains(found))) found = node;
  }
  return found;
}

/** Whether where it is dropped may do what it wants to where it comes from: `effectAllowed = 'copyMove'`. */
const allows = ({ effectAllowed, dropEffect }: DragData): boolean => dropEffect !== 'none' && (/^(?:all|uninitialized)$/.test(effectAllowed) || effectAllowed.toLowerCase().includes(dropEffect));

/** What a browser does unless it is told: the first of what is allowed. */
const usual = ({ effectAllowed }: DragData): DragData['dropEffect'] => (effectAllowed === 'none' ? 'none' : /^link/.test(effectAllowed) ? 'link' : effectAllowed === 'move' ? 'move' : 'copy');

function begin(source: HostInstance, at: Point): Drag | null {
  const drag: Drag = { source, box: source.getBoundingClientRect(), data: new DragData(), over: null, isTaken: false };
  if (tell('onDragStart', source, drag, at)) return null;
  drag.data.phase = 'way';
  return drag;
}

function move(drag: Drag, at: Point): void {
  tell('onDrag', drag.source, drag, at);
  const [before, now] = [drag.over, under(at, drag)];
  drag.over = now;
  if (now !== before) {
    if (now) tell('onDragEnter', now, drag, at, before);
    if (before) tell('onDragLeave', before, drag, at, now);
  }
  drag.data.dropEffect = usual(drag.data);
  drag.isTaken = !!now && tell('onDragOver', now, drag, at) && allows(drag.data);
}

function end(drag: Drag, at: Point, isLetGo: boolean): void {
  const { over, data } = drag;
  const isDropped = isLetGo && drag.isTaken && over !== null;
  if (isDropped) {
    data.phase = 'drop';
    tell('onDrop', over, drag, at);
  } else {
    data.dropEffect = 'none';
    if (over) tell('onDragLeave', over, drag, at);
  }
  data.phase = 'way';
  tell('onDragEnd', drag.source, drag, at);
}

interface Child {
  ref?: Ref<HostInstance>;
  style?: StyleProp<ViewStyle> | ((state: never) => StyleProp<ViewStyle>);
}

/** Puts an element among those that hear of a drag. */
function useHearing(drag: DragAttributes, ref: Ref<HostInstance> | undefined): { node: RefObject<HostInstance | null>; ref: (host: HostInstance | null) => (() => void) | undefined } {
  const latest = useRef(drag);
  useLayoutEffect(() => {
    latest.current = drag;
  });
  const node = useRef<HostInstance | null>(null);
  const take = useCallback(
    (host: HostInstance | null) => {
      if (!host) return undefined;
      node.current = host;
      listening.set(host, latest);
      const detach = attach(ref, host);
      return () => {
        listening.delete(host);
        node.current = null;
        detach();
      };
    },
    [ref],
  );
  return { node, ref: take };
}

/** An element something is dropped on. */
function Zone({ drag, children }: DragsProps): ReactNode {
  const { ref } = useHearing(drag, children.props.ref);
  return cloneElement(children, { ref });
}

/** as long as a finger rests before a browser on a phone picks something up */
const HOLD = 400;

/** An element that is dragged. */
function Source({ drag, children }: DragsProps): ReactNode {
  const { node, ref } = useHearing(drag, children.props.ref);
  const held = useRef<Drag | null>(null);
  const [way, setWay] = useState<Point | null>(null);
  const gesture = usePanGesture({
    enabled: drag.draggable === true || drag.draggable === 'true',
    activateAfterLongPress: HOLD,
    maxPointers: 1,
    // handlers of the app are told, so all of it runs where they do
    runOnJS: true,
    disableReanimated: true,
    onActivate: ({ absoluteX: x, absoluteY: y }) => {
      held.current = node.current && begin(node.current, { x, y });
      if (held.current) setWay({ x: 0, y: 0 });
    },
    onUpdate: ({ absoluteX: x, absoluteY: y, translationX, translationY }) => {
      if (!held.current) return;
      setWay({ x: translationX, y: translationY });
      move(held.current, { x, y });
    },
    onFinalize: ({ absoluteX: x, absoluteY: y, canceled }) => {
      const drag = held.current;
      if (!drag) return;
      held.current = null;
      setWay(null);
      end(drag, { x, y }, !canceled);
    },
  });
  const { style } = children.props;
  const moved = way && (typeof style === 'function' ? (state: never) => carried(style(state), way) : carried(style, way));
  return <GestureDetector gesture={gesture}>{cloneElement(children, { ref, ...(moved ? { style: moved } : {}) })}</GestureDetector>;
}

/** A style that goes with the finger, over everything beside it. */
function carried(style: StyleProp<ViewStyle>, { x, y }: Point): StyleProp<ViewStyle> {
  const own = StyleSheet.flatten(style)?.transform;
  const transform = typeof own === 'string' ? `translateX(${x}px) translateY(${y}px) ${own}` : [{ translateX: x }, { translateY: y }, ...(own ?? [])];
  return [style, { transform, zIndex: 1000 }];
}

export interface DragsProps {
  drag: DragAttributes;
  children: ReactElement<Child>;
}

/**
 * HTML's drag and drop around one element: `draggable`, and the handlers from `onDragStart` to `onDrop`. A finger that
 * rests on the element picks it up, it goes with the finger, and what it is let go over is told as a browser tells it.
 */
export function Drags({ drag, children }: DragsProps): ReactNode {
  return 'draggable' in drag ? <Source drag={drag}>{children}</Source> : <Zone drag={drag}>{children}</Zone>;
}
