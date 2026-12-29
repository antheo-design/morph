import { useMemo, type ComponentType, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { shapeFacts } from './motion-path';

const DASH = /^strokeDash(?:array|offset)$/;

/** `1`, `'28 100'` or `[4, 2]`, each number so many times as long. Shares and words stay as they are. */
function longer(value: unknown, by: number): unknown {
  if (typeof value === 'number') return value * by;
  if (Array.isArray(value)) return value.map((one) => longer(one, by));
  if (typeof value !== 'string') return value;
  return value.replace(/(-?\d*\.?\d+(?:e[-+]?\d+)?)(px)?(?![\d.%a-z])/gi, (_, size: string) => String(Number(size) * by));
}

/** The same for the dashes in a style, or in the frames of its animation. What a hook of Reanimated made is no plain object, and stays. */
function dashesIn(value: unknown, by: number): unknown {
  if (Array.isArray(value)) return value.map((one) => dashesIn(one, by));
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, DASH.test(name) ? longer(one, by) : name === 'animationName' || /^(?:from|to|[\d.]+%)$/.test(name) ? dashesIn(one, by) : one]));
}

/**
 * A shape whose dashes are said in shares of its line: `<path pathLength={1} strokeDasharray="0.5 1" />`. A phone's SVG
 * measures dashes in the units of the drawing, so the line is measured here and the dashes get its length.
 */
export function MeasuredLine<P extends object>({ as, pathLength, ...props }: { as: ComponentType<P>; pathLength?: number | string } & P): ReactNode {
  const Shape = as as ComponentType<Record<string, unknown>>;
  const { strokeDasharray, strokeDashoffset, style, animatedProps, ...shape } = props as Record<string, unknown>;
  const whole = Number(pathLength);
  const by = whole > 0 ? shapeFacts(shape).length / whole : 1;
  // the same object for as long as nothing changes, or its animation would begin again
  const moving = useMemo(() => dashesIn(animatedProps, by), [animatedProps, by]);
  const looks = useMemo(() => dashesIn(Array.isArray(style) ? StyleSheet.flatten(style) : style, by), [style, by]);
  return (
    <Shape
      {...shape}
      {...(strokeDasharray !== undefined && { strokeDasharray: longer(strokeDasharray, by) })}
      {...(strokeDashoffset !== undefined && { strokeDashoffset: longer(strokeDashoffset, by) })}
      {...(looks !== undefined && { style: looks })}
      {...(moving !== undefined && { animatedProps: moving })}
    />
  );
}
