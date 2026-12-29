import { cloneElement, useMemo, type ReactElement, type ReactNode } from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, type PanGestureActiveEvent, type PanGestureConfig } from 'react-native-gesture-handler';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { isAround, within } from './lib-part';
import { resisted } from './lib-slides';
import { apart } from './look-apart';

/** What a finger may do to a carousel, as the UI thread needs it. */
export interface DragRules {
  /** 1, or -1 where slides go from right to left */
  sign: number;
  /** its ends; null in a loop, which has none */
  first: number | null;
  last: number | null;
  /** how much of the finger's way it goes */
  ratio: number;
  /** how much it gives way past an end: 0 for not at all */
  give: number;
  canNext: boolean;
  canPrev: boolean;
  /** false for one that only turns when the finger lets go */
  follows: boolean;
  /** somebody wants to hear of each move */
  tells: boolean;
}

/** What a drag tells the JavaScript thread. */
export interface DragHeard {
  /** a finger came down, or has gone again */
  down: () => void;
  up: () => void;
  begin: (at: number) => void;
  move: (at: number, by: number) => void;
  /** where it is, how far the finger went and how fast it was in points a second, all counted towards the last slide */
  end: (at: number, by: number, speed: number) => void;
}

type Box = ReactElement<{ style?: any; children?: any }>;

/** An element with another style, through whatever only stands around it. */
const worn = (element: Box, style: unknown): Box => (isAround(element.type) ? cloneElement(element, undefined, worn(element.props.children as Box, style)) : cloneElement(element, { style }));

/**
 * Lets a finger move `at` along one axis and leaves the other axis to the page. It moves on the UI thread. It stands in a
 * root of its own, so that an app without one can show it; in an app that has one, the inner one does nothing.
 */
export function SlideDrag({ at, rules, heard, isOn, isAcross, near, children }: { at: SharedValue<number>; rules: SharedValue<DragRules>; heard: DragHeard; isOn: boolean; isAcross: boolean; near: number; children: Box }): ReactNode {
  const from = useSharedValue(0);
  const config = useMemo((): PanGestureConfig => {
    const way = ({ translationX, translationY }: PanGestureActiveEvent): number => {
      'worklet';
      return (isAcross ? translationX * rules.value.sign : translationY) * -1;
    };
    const { down, up, begin, move, end } = heard;
    const stray = Math.max(8, near);
    return {
      enabled: isOn,
      maxPointers: 1,
      ...(isAcross ? { activeOffsetX: [-near, near], failOffsetY: [-stray, stray] } : { activeOffsetY: [-near, near], failOffsetX: [-stray, stray] }),
      onBegin: () => {
        'worklet';
        scheduleOnRN(down);
      },
      onActivate: () => {
        'worklet';
        // what is on its way stops under the finger
        from.value = at.value;
        at.value = from.value;
        scheduleOnRN(begin, from.value);
      },
      onUpdate: (event: PanGestureActiveEvent) => {
        'worklet';
        const { first, last, ratio, give, canNext, canPrev, follows, tells } = rules.value;
        const by = way(event) * ratio;
        const free = from.value + (by > 0 && !canNext ? 0 : by < 0 && !canPrev ? 0 : by);
        const next = first === null || last === null ? free : give ? resisted(free, first, last, give) : Math.min(last, Math.max(first, free));
        if (follows) at.value = next;
        if (tells) scheduleOnRN(move, next, by);
      },
      onDeactivate: (event: PanGestureActiveEvent) => {
        'worklet';
        const speed = (isAcross ? event.velocityX * rules.value.sign : event.velocityY) * -rules.value.ratio;
        scheduleOnRN(end, at.value, way(event), speed);
      },
      onFinalize: () => {
        'worklet';
        scheduleOnRN(up);
      },
    };
  }, [at, from, rules, heard, isOn, isAcross, near]);
  const { around, inside } = apart((within(children) as Box).props.style as StyleProp<TextStyle>);
  return (
    <GestureHandlerRootView style={around}>
      <GestureDetector gesture={usePanGesture(config)}>{worn(children, inside)}</GestureDetector>
    </GestureHandlerRootView>
  );
}
