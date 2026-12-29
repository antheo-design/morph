import type { ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';

/** Radix Progress. */
export function Root({ value, max = 100, getValueLabel, ...props }: PartProps & { value?: number | null; max?: number; getValueLabel?: (value: number, max: number) => string }): ReactNode {
  const known = typeof value === 'number' ? { 'aria-valuenow': value, 'aria-valuetext': getValueLabel?.(value, max) ?? `${Math.round((value / max) * 100)}%` } : {};
  return <Part role="progressbar" {...props} {...known} aria-valuemin={0} aria-valuemax={max} accessible />;
}

export function Indicator(props: PartProps): ReactNode {
  return <Part {...props} />;
}

// the names Radix also gives them
export { Root as Progress, Indicator as ProgressIndicator };
