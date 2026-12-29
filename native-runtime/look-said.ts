/**
 * Whether the props that come with `{...props}` give an element an attribute, with a value when one is asked for: what
 * `data-[selected=true]:p-2` asks of an element whose `data-selected` is written where the component is used.
 */
export function said(name: string, value: string | null, ...given: readonly unknown[]): boolean {
  // the last that names it wins, as in the markup
  const from = given.findLast((props): props is Record<string, unknown> => typeof props === 'object' && props !== null && name in props);
  const own = from?.[name];
  if (own === undefined || own === null) return false;
  return value === null || String(own) === value;
}

/** Whether a style, or one in a list of them, sets a variable of CSS: what `[style*="--speed"]` asks. */
export const sets = (name: string, style: unknown): boolean =>
  Array.isArray(style) ? style.some((one) => sets(name, one)) : typeof style === 'object' && style !== null && (style as Readonly<Record<string, unknown>>)[name] !== undefined;

/** The classes an element is given without those it knows by itself, which are in its own style. */
export const without = (known: string, classes: unknown): string =>
  Array.isArray(classes) ? classes.map((one) => without(known, one)).join(' ') : typeof classes === 'string' ? classes.split(/\s+/).filter((name) => !known.split(' ').includes(name)).join(' ') : '';

/** Whether an element whose classes come from where its component is used was given one of them: what `.is-open .panel` asks. */
export const wears = (name: string, classes: unknown): boolean =>
  Array.isArray(classes) ? classes.some((one) => wears(name, one)) : typeof classes === 'string' && classes.split(/\s+/).includes(name);
