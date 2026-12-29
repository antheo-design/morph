import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import type { TextStyle } from 'react-native';
import type { Css } from './look-css';

/** The variables of CSS that the elements around a component set: `vars['--tone']`. */
export type Vars = Readonly<Record<`--${string}`, Css>>;

/** A style, or a list of them as React Native takes it; only what starts with `--` is read. */
type Given = object | string | number | false | null | undefined | readonly Given[];

const Around = createContext<Vars>({});

const isVariable = (name: string): name is `--${string}` => name.startsWith('--');

/** Adds the variables of a style to others. The later one of a list wins, and one that is not said changes nothing. */
function add(into: Record<`--${string}`, Css>, given: Given): void {
  if (typeof given !== 'object' || given === null) return;
  if (Array.isArray(given)) return void (given as readonly Given[]).forEach((one) => add(into, one));
  for (const [name, value] of Object.entries(given) as [string, unknown][]) if (isVariable(name) && (typeof value === 'number' || (typeof value === 'string' && value !== ''))) into[name] = value;
}

/**
 * What an element sets, as text. A variable may be worked out from others of the same element, in whatever order they
 * stand (`--high: calc(var(--size) * 2)`), so they are read again for as long as one changes: at most as often as there
 * are variables, after which only those that ask each other in a circle are left, and those have no value on the web.
 */
function textOf(set: Given | ((vars: Vars) => Given), around: Vars): string {
  let own: Record<`--${string}`, Css> = {};
  if (typeof set !== 'function') {
    add(own, set);
    return JSON.stringify(own);
  }
  let text = '{}';
  for (let round = 0; round <= Object.keys(own).length + 1; round += 1) {
    const next: typeof own = {};
    add(next, set({ ...around, ...own }));
    const now = JSON.stringify(next);
    if (now === text) break;
    [own, text] = [next, now];
  }
  return text;
}

/**
 * Hands the variables of a style down to everything inside, also in other components, on top of those that come from
 * around it. The object stays the same for as long as no variable changes, so that nothing inside renders again for it.
 */
export function VarScope({ set, children }: { set?: Given | ((vars: Vars) => Given); children?: ReactNode | ((vars: Vars) => ReactElement) }): ReactNode {
  const around = useContext(Around);
  const text = textOf(set, around);
  const vars = useMemo<Vars>(() => (text === '{}' ? around : { ...around, ...(JSON.parse(text) as Vars) }), [around, text]);
  // always the same elements, whatever is set: another shape would make what is inside anew
  return <Around.Provider value={vars}>{typeof children === 'function' ? children(vars) : children}</Around.Provider>;
}

/** The variables that the elements around the component set. */
export const useVars = (): Vars => useContext(Around);

/** A style with variables in it, for a component that puts it on an element of its own: React Native has no word for them. */
export const cssVars = (style: Vars & TextStyle): TextStyle => style;
