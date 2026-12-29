import { createContext, use, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PanResponder, View, type AccessibilityActionEvent, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useLabelOf } from './form-scope';
import { Part, resolved, type PartProps } from './lib-part';
import { IDLE, useControlled } from './lib-state';
import { areApart, snapped, valueAt, shareOf } from './lib-steps';
import { Content } from './text-content';

/** Radix Slider: a finger anywhere on it moves the nearest thumb. */

interface Slider {
  values: number[];
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  horizontal: boolean;
  /** the thumbs in the order they stand, by which each finds its value */
  thumbs: readonly string[];
  join: (id: string) => () => void;
}

const Around = createContext<Slider | null>(null);

export interface RootProps extends PartProps {
  value?: number[];
  defaultValue?: number[];
  onValueChange?: (value: number[]) => void;
  onValueCommit?: (value: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  orientation?: 'horizontal' | 'vertical';
  inverted?: boolean;
  name?: string;
  minStepsBetweenThumbs?: number;
}

export function Root({ value, defaultValue, onValueChange, onValueCommit, min = 0, max = 100, step = 1, orientation = 'horizontal', inverted = false, name: _name, minStepsBetweenThumbs = 0, disabled = false, children, style, textStyle: _text, asChild: _child, ...props }: RootProps): ReactNode {
  const [values, set] = useControlled(value, defaultValue ?? [min], onValueChange);
  const horizontal = orientation === 'horizontal';
  const length = useRef(0);
  const [drag] = useState(() => ({ index: 0, from: 0 }));
  // where the thumbs are, and what was asked last: an owner who says no leaves the first as it is
  const latest = useRef(values);
  const asked = useRef(values);
  useLayoutEffect(() => {
    latest.current = values;
    asked.current = values;
  });
  const [thumbs, setThumbs] = useState<readonly string[]>([]);
  const join = useCallback((id: string) => {
    setThumbs((old) => [...old, id]);
    return () => setThumbs((old) => old.filter((other) => other !== id));
  }, []);
  const move = (index: number, next: number): void => {
    const to = snapped(next, min, max, step);
    if (latest.current[index] === to) return;
    const made = latest.current.map((old, i) => (i === index ? to : old)).sort((a, b) => a - b);
    if (!areApart(made, minStepsBetweenThumbs * step)) return;
    drag.index = made.indexOf(to);
    if (value === undefined) latest.current = made;
    asked.current = made;
    set(made);
  };
  const to = useRef(move);
  to.current = move;
  const commit = useRef(onValueCommit);
  commit.current = onValueCommit;
  // a vertical slider grows upwards
  const backwards = horizontal ? inverted : !inverted;
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event: GestureResponderEvent) => {
          const at = valueAt(horizontal ? event.nativeEvent.locationX : event.nativeEvent.locationY, length.current, min, max, backwards);
          drag.from = at;
          const near = latest.current.reduce((best, v, i) => (Math.abs(v - at) < Math.abs((latest.current[best] ?? 0) - at) ? i : best), 0);
          drag.index = near;
          to.current(near, at);
        },
        onPanResponderMove: (_event, gesture) => {
          if (!length.current) return;
          const share = (horizontal ? gesture.dx : gesture.dy) / length.current;
          to.current(drag.index, drag.from + (backwards ? -share : share) * (max - min));
        },
        onPanResponderRelease: () => commit.current?.(asked.current),
      }),
    [disabled, horizontal, backwards, min, max, drag],
  );
  const step_ = (event: AccessibilityActionEvent): void => {
    const by = event.nativeEvent.actionName === 'increment' ? step : event.nativeEvent.actionName === 'decrement' ? -step : 0;
    if (!by || disabled) return;
    to.current(0, (latest.current[0] ?? min) + by);
    commit.current?.(asked.current);
  };
  const now = { ...IDLE, disabled, horizontal, vertical: !horizontal };
  const named = useLabelOf(props.id);
  return (
    <Around value={{ values, min, max, step, disabled, horizontal, thumbs, join }}>
      <View
        {...responder.panHandlers}
        id={props.id}
        testID={props['data-testid'] as string | undefined}
        accessible
        role="slider"
        aria-label={props['aria-label'] ?? named}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={values[0]}
        aria-disabled={disabled}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={step_}
        onLayout={(event) => {
          length.current = horizontal ? event.nativeEvent.layout.width : event.nativeEvent.layout.height;
        }}
        hitSlop={12}
        style={[{ justifyContent: 'center' }, horizontal ? { width: '100%' } : { height: '100%', alignItems: 'center' }, resolved(style, now) as StyleProp<ViewStyle>]}
      >
        {/* the parts take no touches, so that the place of a touch is counted from the slider */}
        <View pointerEvents="none" style={horizontal ? { width: '100%', justifyContent: 'center' } : { height: '100%', alignItems: 'center' }}><Content>{children}</Content></View>
      </View>
    </Around>
  );
}

export function Track(props: PartProps): ReactNode {
  const slider = use(Around);
  return <Part {...props} state={{ horizontal: slider?.horizontal, vertical: !slider?.horizontal, disabled: slider?.disabled }} />;
}

export function Range({ style, ...props }: PartProps): ReactNode {
  const slider = use(Around);
  if (!slider) return null;
  const shares = slider.values.map((v) => shareOf(v, slider.min, slider.max));
  const start = shares.length > 1 ? Math.min(...shares) : 0;
  const size = Math.max(...shares) - start;
  const where: ViewStyle = slider.horizontal ? { position: 'absolute', left: `${start * 100}%`, width: `${size * 100}%` } : { position: 'absolute', bottom: `${start * 100}%`, height: `${size * 100}%` };
  return <Part {...props} style={[resolved(style, { ...IDLE, horizontal: slider.horizontal, vertical: !slider.horizontal }) as StyleProp<ViewStyle>, where]} />;
}

export function Thumb({ style, ...props }: PartProps): ReactNode {
  const slider = use(Around);
  const id = useId();
  const join = slider?.join;
  useLayoutEffect(() => join?.(id), [join, id]);
  const index = Math.max(0, slider?.thumbs.indexOf(id) ?? 0);
  if (!slider) return null;
  const share = shareOf(slider.values[index] ?? slider.min, slider.min, slider.max);
  const at: ViewStyle = slider.horizontal ? { position: 'absolute', left: `${share * 100}%`, transform: [{ translateX: '-50%' }] } : { position: 'absolute', bottom: `${share * 100}%`, transform: [{ translateY: '50%' }] };
  return <Part {...props} style={[resolved(style, { ...IDLE, disabled: slider.disabled }) as StyleProp<ViewStyle>, at]} />;
}

// the names Radix also gives them
export { Root as Slider, Track as SliderTrack, Range as SliderRange, Thumb as SliderThumb };
