import Slider from '@react-native-community/slider';
import { useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';
import { syntheticEvent } from './element-events';
import { viewProps } from './element-props';
import { useField } from './form-field';
import type { FieldElement, FieldRef } from './form-scope';
import type { TextFieldAttributes } from './form-text';

export interface RangeProps extends TextFieldAttributes {
  ref?: FieldRef;
  /** the fill up to the thumb (`accent-color`) */
  color?: ColorValue;
}

const number = (value: unknown, otherwise: number): number => (value === undefined || value === '' || Number.isNaN(Number(value)) ? otherwise : Number(value));

/** An `<input type="range">` as the system's slider, with the browser's defaults: 0 to 100 in whole steps, from the middle. */
export function Range(props: RangeProps): ReactNode {
  const { ref, id, name, value, defaultValue, onChange, onInput, style, color } = props;
  const min = number(props.min, 0);
  const max = Math.max(min, number(props.max, 100));
  const step = props.step === 'any' ? 0 : number(props.step, 1);
  /** the nearest value the browser would take */
  const fit = (wanted: number): number => {
    const stepped = step ? min + Math.round((wanted - min) / step) * step : wanted;
    return Number(Math.min(max, Math.max(min, stepped)).toFixed(10));
  };
  const initial = fit(number(defaultValue, (min + max) / 2));
  const [own, setOwn] = useState(initial);
  const shown = value === undefined ? own : fit(number(value, (min + max) / 2));
  const now = useRef(shown);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    now.current = shown;
  });
  const field = useField(
    {
      id, name, type: 'range', disabled: props.disabled,
      read: () => String(now.current),
      write: (next) => setOwn(fit(Number(next))),
      entries: () => [String(now.current)],
      reset: () => setOwn(initial),
      problem: () => null,
      press: () => {},
    },
    ref,
  );
  return (
    <Slider
      {...viewProps(props)}
      ref={(node: unknown) => field.ref(node as FieldElement | null)}
      id={id}
      aria-label={props['aria-label'] ?? field.label}
      minimumValue={min}
      maximumValue={max}
      step={step}
      value={shown}
      disabled={field.disabled}
      minimumTrackTintColor={typeof color === 'string' ? color : undefined}
      onValueChange={(next) => {
        const taken = fit(next);
        if (taken === now.current) return;
        now.current = taken;
        setOwn(taken);
        onInput?.(syntheticEvent('input', field.element(), null));
        onChange?.(syntheticEvent('change', field.element(), null));
        settle();
      }}
      style={style as StyleProp<ViewStyle>}
    />
  );
}
