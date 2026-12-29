/** The maths of a slider. */

export function snapped(value: number, min: number, max: number, step: number): number {
  const on = step > 0 ? min + Math.round((value - min) / step) * step : value;
  const digits = (String(step).split('.')[1] ?? '').length;
  return Math.min(max, Math.max(min, Number(on.toFixed(digits))));
}

/** Whether the values stand at least `least` apart, in the order they are in. */
export function areApart(values: readonly number[], least: number): boolean {
  // sums of steps such as 0.1 are off by a hair
  return values.every((value, i) => i === 0 || value - (values[i - 1] ?? value) >= least - 1e-9 * Math.max(1, Math.abs(value)));
}

export function shareOf(value: number, min: number, max: number): number {
  return max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
}

/** The value under a finger that is `at` points along a slider of `length` points. */
export function valueAt(at: number, length: number, min: number, max: number, backwards: boolean): number {
  const share = length > 0 ? Math.min(1, Math.max(0, at / length)) : 0;
  return min + (backwards ? 1 - share : share) * (max - min);
}
