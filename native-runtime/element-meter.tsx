import type { ReactNode, Ref } from 'react';
import { ActivityIndicator, StyleSheet, View, type ColorValue, type HostInstance } from 'react-native';
import { viewProps } from './element-props';
import type { ElementAttributes } from './element-types';

export interface MeterAttributes extends ElementAttributes {
  value?: number | string;
  min?: number | string;
  max?: number | string;
  low?: number;
  high?: number;
  optimum?: number;
}

export interface MeterProps extends MeterAttributes {
  ref?: Ref<HostInstance>;
  /** the filled part (`accent-color`) */
  color?: ColorValue;
}

/** A `<progress>` or, with `role="meter"`, a `<meter>`: a bar filled up to its value. A progress with no value is still going on. */
export function Meter({ ref, value, min = 0, max = 1, color, ...props }: MeterProps): ReactNode {
  const { style, ...shared } = viewProps(props);
  if (value === undefined) return <ActivityIndicator accessible role="progressbar" {...shared} color={color} style={style} />;
  const [from, to] = [number(min, 0), number(max, 1)];
  const now = Math.min(to, Math.max(from, number(value, 0)));
  return (
    <View accessible role="progressbar" aria-valuemin={from} aria-valuemax={to} aria-valuenow={now} {...shared} ref={ref} style={[styles.track, style]}>
      <View style={[styles.fill, { width: `${to > from ? ((now - from) / (to - from)) * 100 : 0}%` }, color !== undefined && { backgroundColor: color }]} />
    </View>
  );
}

/** What a browser counts for an attribute that holds no number. */
const number = (value: number | string, otherwise: number): number => (Number.isFinite(Number(value)) ? Number(value) : otherwise);

const styles = StyleSheet.create({
  track: { width: 160, height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: '#e6e6e6' },
  fill: { height: '100%', backgroundColor: '#0075ff' },
});
