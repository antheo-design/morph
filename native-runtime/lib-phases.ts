import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { lastsFor, useShown, type Shown } from './lib-shown';
import type { PartState } from './lib-state';

/**
 * How a part of Headless UI comes and goes: it is there with its closed look first (`data-closed`), goes to its own look
 * while `data-enter` says so, and back again while `data-leave` does. Each step takes as long as the transition or the
 * animation of its style.
 */

/** Something that opens and closes, and stays for as long as its parts take to leave. */
export interface Owner extends Shown {
  open: boolean;
  /** it was there from the start, and does not come in */
  isFirst: boolean;
}

export function useOwner(open: boolean, appear = false): Owner {
  const shown = useShown(open);
  const [isFirst, setFirst] = useState(open && !appear);
  if (!open && isFirst) setFirst(false);
  return { open, isFirst, ...shown };
}

/** What an author wants to know of it. */
export interface Heard {
  beforeEnter?: () => void;
  afterEnter?: () => void;
  beforeLeave?: () => void;
  afterLeave?: () => void;
}

type Phase = 'before' | 'coming' | 'there';

/** What a part is in on its way; `styleIn` gives its style in a state, which says how long the way takes. */
export function usePhases({ open, isFirst, stay }: Owner, plays: boolean, styleIn: (state: Partial<PartState>) => unknown, heard: Heard): Partial<PartState> {
  const [phase, setPhase] = useState<Phase>(open && plays && !isFirst ? 'before' : 'there');
  const [was, setWas] = useState(open);
  if (was !== open) {
    setWas(open);
    if (open) setPhase(plays ? 'before' : 'there');
  }
  const enter = plays && open && phase !== 'there';
  const leave = plays && !open;
  const state = { open, closed: plays && (!open || phase === 'before'), enter, leave, transition: enter || leave };
  const latest = useRef({ heard, styleIn });
  latest.current = { heard, styleIn };
  const lasts = (): number => (plays ? lastsFor(StyleSheet.flatten(latest.current.styleIn(state) as never)) : 0);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const isNew = !mounted.current;
    mounted.current = true;
    if (open) {
      if (isFirst) return undefined;
      latest.current.heard.beforeEnter?.();
      if (!plays) latest.current.heard.afterEnter?.();
      return undefined;
    }
    if (isNew) return undefined;
    const time = lasts();
    stay(time);
    latest.current.heard.beforeLeave?.();
    let isOver = false;
    const end = (): void => {
      if (!isOver) latest.current.heard.afterLeave?.();
      isOver = true;
    };
    const timer = setTimeout(end, time);
    const ends = Date.now() + time - 50;
    return () => {
      clearTimeout(timer);
      // its owner took it away at the end, a moment before this could
      if (Date.now() >= ends) end();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !plays || phase === 'there') return undefined;
    if (phase === 'coming') {
      const timer = setTimeout(() => {
        setPhase('there');
        latest.current.heard.afterEnter?.();
      }, lasts());
      return () => clearTimeout(timer);
    }
    // its closed look has to be on the screen before it can go from there
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPhase('coming'));
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, plays, phase]);
  return state;
}
