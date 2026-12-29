import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';

/**
 * What closes stays on the screen for as long as the animation of its closed state runs (`data-[state=closed]:animate-out`),
 * as Radix keeps it on the page. Each part that leaves says how long it takes; the owner of the open state waits for the
 * longest, and takes away at once what has nothing to play.
 */
export interface Shown {
  /** it is on the screen: open, or on its way out */
  isThere: boolean;
  /** a part says how many milliseconds it takes to leave */
  stay: (time: number) => void;
}

export function useShown(open: boolean): Shown {
  const [stays, setStays] = useState(open);
  if (open && !stays) setStays(true);
  const longest = useRef(0);
  const stay = useCallback((time: number) => {
    longest.current = Math.max(longest.current, time);
  }, []);
  // the parts have said their times before their owner gets to this
  useLayoutEffect(() => {
    const time = longest.current;
    longest.current = 0;
    if (open || !stays) return undefined;
    if (!time) return setStays(false);
    const timer = setTimeout(() => setStays(false), time);
    return () => clearTimeout(timer);
  }, [open, stays]);
  return { isThere: open || stays, stay };
}

/** The end of an animation is kept until the part is gone: the element is as it was before it for no moment. */
const KEPT = { animationFillMode: 'forwards' } as ViewStyle;

type Played = { [name in `animation${'Name' | 'Duration' | 'Delay' | 'IterationCount'}`]?: unknown };

/** A part of something that closes: says how long the animation of its closed state takes, and gives the style that holds its end. */
export function useLeaving(open: boolean, style: unknown, stay: ((time: number) => void) | undefined): ViewStyle | null {
  const played = StyleSheet.flatten(style as never) as Played | undefined;
  const name = played?.animationName;
  const before = useRef<unknown>(undefined);
  const latest = useRef(played);
  latest.current = played;
  useLayoutEffect(() => {
    const now = latest.current;
    if (open) before.current = now?.animationName;
    // an animation that ran already does not start again
    else if (now?.animationName && !isSame(now.animationName, before.current)) stay?.(timeOf(now));
  }, [open, stay]);
  return open || !name ? null : KEPT;
}

type Moved = { [name in `transition${'Duration' | 'Delay' | 'Property'}`]?: unknown };

/** How long a style takes to get from one look to the next: its transitions and its animation. */
export function lastsFor(style: (Played & Moved) | undefined): number {
  if (!style) return 0;
  const lists = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value ?? 0]);
  const [durations, delays] = [lists(style.transitionDuration), lists(style.transitionDelay)];
  const moves = style.transitionProperty === 'none' ? 0 : Math.max(...durations.map((time, i) => (inTime(time) ? inTime(time) + inTime(delays[i % delays.length]) : 0)));
  return Math.max(moves, style.animationName ? timeOf(style) : 0);
}

const isSame = (one: unknown, other: unknown): boolean => one === other || JSON.stringify(one) === JSON.stringify(other);

/** How long an animation takes: the longest, when there are several at once. */
function timeOf({ animationName, animationDuration, animationDelay, animationIterationCount }: Played): number {
  const count = Array.isArray(animationName) ? animationName.length : 1;
  const at = (value: unknown, i: number): unknown => (Array.isArray(value) ? value[i % value.length] : value);
  let longest = 0;
  for (let i = 0; i < count; i++) {
    const times = at(animationIterationCount, i) ?? 1;
    // one without an end has none to wait for
    if (typeof times === 'number') longest = Math.max(longest, inTime(at(animationDelay, i)) + inTime(at(animationDuration, i)) * times);
  }
  return longest;
}

/** `200`, `'200ms'` and `'.2s'` in milliseconds. */
function inTime(value: unknown): number {
  if (typeof value === 'number') return value;
  const [, number, unit] = /^\s*(-?[\d.]+)(m?s)\s*$/.exec(String(value)) ?? [];
  return number ? Number(number) * (unit === 's' ? 1000 : 1) : 0;
}
