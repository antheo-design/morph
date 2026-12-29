/** A time of CSS (`'0.3s'`, `'150ms'`) in milliseconds, which is how Reanimated counts. What is no time is none. */
export function milliseconds(time: string | undefined): number {
  const [, value, unit] = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(m?s)\s*$/i.exec(time ?? '') ?? [];
  return value === undefined ? 0 : Number(value) * (unit?.toLowerCase() === 'ms' ? 1 : 1000);
}
