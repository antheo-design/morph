import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';

/** Hears that something fits, by whoever says so, or no longer does. */
type Hear = (by: object, fits: boolean) => void;

const Around = createContext<Readonly<Record<string, readonly Hear[]>>>({});

/** Asks whether something in an element is what a style looks for: `has-[[data-state=checked]]:border-blue-500`. */
export function HoldScope({ name, set, children }: { name: string; set: (holds: boolean) => void; children: ReactNode }): ReactNode {
  const around = useContext(Around);
  const [saying] = useState(() => new Set<object>());
  const hear = useCallback<Hear>((by, fits) => {
    if (fits) saying.add(by);
    else saying.delete(by);
    set(saying.size > 0);
  }, [saying, set]);
  const heard = useMemo(() => ({ ...around, [name]: [...(around[name] ?? []), hear] }), [around, name, hear]);
  return <Around.Provider value={heard}>{children}</Around.Provider>;
}

/** Tells every element around it that asks for such a thing, for as long as it is one. */
export function Holdable({ name, fits, children }: { name: string; fits: boolean; children: ReactNode }): ReactNode {
  const hears = useContext(Around)[name];
  const [itself] = useState(() => ({}));
  useLayoutEffect(() => {
    if (!fits || !hears) return undefined;
    for (const hear of hears) hear(itself, true);
    return () => {
      for (const hear of hears) hear(itself, false);
    };
  }, [fits, hears, itself]);
  return children;
}
