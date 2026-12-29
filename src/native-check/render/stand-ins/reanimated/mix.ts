/** A colour part of the way between two. */
export type MixColours = (at: number, from: string, to: string) => string;

const MEASURE = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%|deg|rad|px)?$/i;

/** What each transform is when it does nothing, for a list that is shorter than the other: nothing in the unit of what it meets. */
function restOf(name: string, other: unknown): unknown {
  if (/^(?:scale|scaleX|scaleY)$/.test(name)) return 1;
  const unit = typeof other === 'string' ? MEASURE.exec(other)?.[2] : undefined;
  return unit ? `0${unit}` : /^(?:rotate|skew)/.test(name) ? '0deg' : 0;
}

/**
 * A style value part of the way from one to another, as CSS mixes them; null when the two cannot be mixed and the
 * value jumps. `colours` is given when the property holds a colour.
 */
export function mixed(at: number, from: unknown, to: unknown, colours: MixColours | null): unknown {
  if (typeof from === 'number' && typeof to === 'number') return from + (to - from) * at;
  if (typeof from === 'string' && typeof to === 'string') {
    if (colours) return colours(at, from, to);
    const a = MEASURE.exec(from);
    const b = MEASURE.exec(to);
    if (!a || !b || (a[2] ?? '') !== (b[2] ?? '')) return null;
    return `${Number(a[1]) + (Number(b[1]) - Number(a[1])) * at}${a[2] ?? ''}`;
  }
  // a share mixes with nothing as with 0%; with other points Reanimated asks for the size, which is not known here
  if (from === 0 && typeof to === 'string' && to.endsWith('%')) return mixed(at, '0%', to, null);
  if (to === 0 && typeof from === 'string' && from.endsWith('%')) return mixed(at, from, '0%', null);
  if (Array.isArray(from) && Array.isArray(to)) return transforms(at, from as Record<string, unknown>[], to as Record<string, unknown>[]);
  return null;
}

/** Two transform lists mix step by step when they hold the same steps in the same order, one possibly longer. */
function transforms(at: number, from: Record<string, unknown>[], to: Record<string, unknown>[]): unknown {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < Math.max(from.length, to.length); i++) {
    const a = from[i];
    const b = to[i];
    const name = Object.keys(a ?? b ?? {})[0];
    if (name === undefined || (a && b && !(name in b))) return null;
    const value = mixed(at, a ? a[name] : restOf(name, b?.[name]), b ? b[name] : restOf(name, a?.[name]), null);
    if (value === null) return null;
    out.push({ [name]: value });
  }
  return out;
}
