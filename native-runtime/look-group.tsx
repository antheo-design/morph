import { createContext, useContext, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import type { PartState } from './lib-state';

type Says = Readonly<Record<string, unknown>>;

interface Around {
  says: Says;
  /** what a part of a library is in, which the web writes as `data-state` */
  part: PartState | null;
}

const Groups = createContext<Readonly<Record<string, readonly Around[]>>>({});

/** Only these can be asked for by a style; `fits` is said of an element that is what a part of a selector asks. */
const ASKED = /^(?:(?:data|aria)-|fits$)/;

const askedOf = (says: object): Says => Object.fromEntries(Object.entries(says).filter(([name, value]) => ASKED.test(name) && value !== undefined && value !== null));

const isSame = (a: Says, b: Says): boolean => {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name]);
};

/** Tells the components inside an element with the class `group/item` what its attributes are, for `group-data-[size=sm]/item:p-2`. */
export function GroupScope({ name, says, part = null, children }: { name: string; says: object; part?: PartState | null; children: ReactNode }): ReactNode {
  const around = useContext(Groups);
  const last = useRef<Says>({});
  const now = askedOf(says);
  // the same object for as long as nothing changes, so that what is inside does not render again for nothing
  const kept = isSame(last.current, now) ? last.current : now;
  last.current = kept;
  const groups = useMemo(() => ({ ...around, [name]: [...(around[name] ?? []), { says: kept, part }] }), [around, name, kept, part]);
  return <Groups.Provider value={groups}>{children}</Groups.Provider>;
}

const STATES: Readonly<Record<string, (part: PartState) => boolean>> = {
  open: (p) => p.open, closed: (p) => !p.open, checked: (p) => p.checked, unchecked: (p) => !p.checked && !p.indeterminate, indeterminate: (p) => p.indeterminate,
  active: (p) => p.active, inactive: (p) => !p.active, on: (p) => p.on, off: (p) => !p.on,
};
const SIDES: Readonly<Record<string, keyof PartState>> = { top: 'sideTop', right: 'sideRight', bottom: 'sideBottom', left: 'sideLeft' };
const FLAGS: Readonly<Record<string, keyof PartState>> = {
  'data-disabled': 'disabled', 'aria-disabled': 'disabled', 'data-highlighted': 'highlighted', 'data-selected': 'selected', 'aria-selected': 'selected',
  'aria-checked': 'checked', 'aria-expanded': 'open', 'aria-pressed': 'on',
};

function partHas(part: PartState, name: string, value: string | undefined): boolean {
  if (name === 'data-state') return value === undefined || (STATES[value]?.(part) ?? false);
  if (name === 'data-orientation') return value === undefined ? part.horizontal || part.vertical : value === 'horizontal' ? part.horizontal : value === 'vertical' && part.vertical;
  if (name === 'data-side' || name === 'data-vaul-drawer-direction') return value === undefined ? Object.values(SIDES).some((side) => part[side]) : SIDES[value] !== undefined && part[SIDES[value]];
  const flag = FLAGS[name];
  if (flag !== undefined && (value === undefined || value === 'true')) return part[flag];
  // a part of UI SDK tells every attribute its primitive gives it: `dataStatusFailed` (native-runtime/sdk-draw)
  const own: unknown = Reflect.get(part, (value === undefined ? name : `${name}-${value}`).replace(/[^\w]+(\w?)/g, (_, letter: string) => letter.toUpperCase()));
  return own === true;
}

/** The elements around a component that have the class `group/item`. */
export class Group {
  constructor(private readonly around: readonly Around[]) {}

  /** Whether one of them has an attribute, with a value when one is asked for. */
  has(name: string, value?: string): boolean {
    return this.around.some(({ says, part }) => {
      const own = says[name];
      if (own !== undefined) return value === undefined || String(own) === value;
      return part !== null && partHas(part, name, value);
    });
  }

  /** Whether one of them is what a style asks: for a name that is a part of a selector, such as `.frame[data-paused]`. */
  fits(): boolean {
    return this.around.some(({ says }) => Boolean(says['fits']));
  }

  /** The same of the place the component itself is used in: the nearest one that says something answers for it. */
  fitsHere(): boolean {
    return Boolean(this.around.findLast(({ says }) => 'fits' in says)?.says['fits']);
  }
}

/** Tells markup that is in no component, or is handed to one (`icon={<Bell />}`), whether what shows it is what a style asks for; `atAll`: or anything around that. */
export function AskHere({ children }: { children: (here: (name: string, atAll?: boolean) => boolean) => ReactElement }): ReactElement {
  const around = useContext(Groups);
  return children((name, atAll = false) => {
    const group = new Group(around[name] ?? []);
    return atAll ? group.fits() : group.fitsHere();
  });
}

export function useGroup(name: string): Group {
  const around = useContext(Groups)[name];
  return useMemo(() => new Group(around ?? []), [around]);
}
