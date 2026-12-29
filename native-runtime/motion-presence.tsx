import { Children, isValidElement, use, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Key, type ReactElement, type ReactNode } from 'react';
import { PresenceContext, type PresenceState } from './motion-config';

export interface AnimatePresenceProps {
  children?: ReactNode;
  /** false: what is there from the start does not move in */
  initial?: boolean;
  /** handed to `exit` variants that are functions, also of what is already gone from the markup */
  custom?: unknown;
  /** `wait`: the next comes when the last has gone. `popLayout`: what leaves gives up its place at once. */
  mode?: 'sync' | 'wait' | 'popLayout';
  /** called when everything that was leaving has gone */
  onExitComplete?: () => void;
  /** leaves with the AnimatePresence around it, exits and all */
  propagate?: boolean;
  presenceAffectsLayout?: boolean;
}

const keyOf = (child: ReactElement): Key => child.key ?? '';
const elementsOf = (children: ReactNode): ReactElement[] => Children.toArray(children).filter(isValidElement);

/** Keeps what leaves the markup on the screen until its `exit` animation is over. Its children need keys. */
export function AnimatePresence({ children, initial = true, custom, mode = 'sync', onExitComplete, propagate = false }: AnimatePresenceProps): ReactNode {
  const [isHere, safeToRemove] = usePresence(propagate);
  const present = useMemo(() => elementsOf(children), [children]);
  const keys = propagate && !isHere ? [] : present.map(keyOf);
  const [diffed, setDiffed] = useState(present);
  const [shown, setShown] = useState(present);
  /** for each child that leaves: whether it is done */
  const [leaving] = useState(() => new Map<Key, boolean>());
  const isFirst = useRef(true);
  const afterExit = useRef<(() => void) | undefined>(undefined);

  useEffect(
    () => () => {
      const tell = afterExit.current;
      afterExit.current = undefined;
      tell?.();
    },
    [shown],
  );
  const said = keys.join(' ');
  useLayoutEffect(() => {
    isFirst.current = false;
    for (const child of shown) {
      const key = keyOf(child);
      if (keys.includes(key)) leaving.delete(key);
      else if (!leaving.get(key)) leaving.set(key, false);
    }
    if (propagate && !isHere && !shown.length) safeToRemove?.();
    // the keys stand for the children
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, said, isHere]);

  if (present !== diffed) {
    // what leaves stays right after the child it followed
    let next = [...present];
    const gone: ReactElement[] = [];
    let at = 0;
    for (const child of shown) {
      const index = keys.indexOf(keyOf(child));
      if (index >= 0) at = index + gone.length + 1;
      else {
        next.splice(at++, 0, child);
        gone.push(child);
      }
    }
    if (gone.every((child) => leaving.get(keyOf(child)))) next = present;
    else if (mode === 'wait') next = gone;
    setShown(next);
    setDiffed(present);
    return null;
  }

  const left = (key: Key): void => {
    if (leaving.get(key) !== false) return;
    leaving.set(key, true);
    if (![...leaving.values()].every(Boolean)) return;
    afterExit.current = onExitComplete;
    // looks at the children again, as they are by then
    setDiffed([]);
    if (propagate) safeToRemove?.();
  };
  return shown.map((child) => {
    const key = keyOf(child);
    const isPresent = !(propagate && !isHere) && (present === shown || keys.includes(key));
    return (
      <PresenceChild key={key} isPresent={isPresent} initial={!isFirst.current || initial} custom={custom} pops={mode === 'popLayout'} onLeft={() => left(key)}>
        {child}
      </PresenceChild>
    );
  });
}

function PresenceChild({ children, isPresent, initial, custom, pops, onLeft }: { children: ReactNode; isPresent: boolean; initial: boolean; custom: unknown; pops: boolean; onLeft: () => void }): ReactNode {
  const id = useId();
  /** the elements in it that move out, and whether each has */
  const [moving] = useState(() => new Map<string, boolean>());
  const latest = useRef({ isPresent, onLeft });
  useLayoutEffect(() => {
    latest.current = { isPresent, onLeft };
  });
  const check = useCallback(() => {
    if (!latest.current.isPresent && [...moving.values()].every(Boolean)) latest.current.onLeft();
  }, [moving]);
  const register = useCallback(
    (child: string) => {
      moving.set(child, false);
      return () => {
        moving.delete(child);
        if (!moving.size) check();
      };
    },
    [moving, check],
  );
  const context = useMemo((): PresenceState => {
    for (const child of moving.keys()) moving.set(child, false);
    return {
      id,
      isPresent,
      initial,
      custom,
      pops,
      register,
      onExitComplete: (child) => {
        moving.set(child, true);
        check();
      },
    };
  }, [id, isPresent, initial, custom, pops, register, moving, check]);
  // nothing in it moves out: it goes at once
  useEffect(() => {
    if (!isPresent && !moving.size) check();
  }, [isPresent, moving, check]);
  return <PresenceContext value={context}>{children}</PresenceContext>;
}

/** Whether a component is still in the markup, and what lets it go when it is not. */
export function usePresence(subscribe = true): [isPresent: true, safeToRemove: null] | [isPresent: true] | [isPresent: false, safeToRemove: () => void] {
  const context = use(PresenceContext);
  const id = useId();
  const register = context?.register;
  useEffect(() => (subscribe ? register?.(id) : undefined), [subscribe, register, id]);
  if (!context) return [true, null];
  return context.isPresent ? [true] : [false, () => subscribe && context.onExitComplete(id)];
}

export function useIsPresent(): boolean {
  return use(PresenceContext)?.isPresent ?? true;
}
