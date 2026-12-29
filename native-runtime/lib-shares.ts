/** The maths of panels that share a length, in percent. */

export function sharesOf(wanted: readonly (number | null)[]): number[] {
  const given = wanted.reduce<number>((sum, one) => sum + (one ?? 0), 0);
  const open = wanted.filter((one) => one === null).length;
  return wanted.map((one) => one ?? Math.max(0, 100 - given) / open);
}

/** The line after panel `before` moved by `by` percent: the two beside it give and take, within their limits. */
export function resized(shares: readonly number[], limits: readonly { minSize: number; maxSize: number }[], before: number, by: number): number[] {
  const [a, b, one, two] = [shares[before], shares[before + 1], limits[before], limits[before + 1]];
  if (a === undefined || b === undefined || !one || !two) return [...shares];
  const low = Math.max(one.minSize - a, b - two.maxSize);
  const high = Math.min(one.maxSize - a, b - two.minSize);
  const moved = Math.min(high, Math.max(low, by));
  return shares.map((share, i) => (i === before ? a + moved : i === before + 1 ? b - moved : share));
}
