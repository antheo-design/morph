import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Side } from './lib-place';

/** What a part of a component says of itself: the web writes it as `data-state`, `data-disabled` and `data-side`. */
export interface PartState {
  pressed: boolean;
  open: boolean;
  checked: boolean;
  indeterminate: boolean;
  active: boolean;
  on: boolean;
  highlighted: boolean;
  selected: boolean;
  /** a field shows its placeholder, because nothing is chosen */
  placeholder: boolean;
  disabled: boolean;
  horizontal: boolean;
  vertical: boolean;
  /** the side it opened on, or the edge of the screen a drawer comes from */
  sideTop: boolean;
  sideRight: boolean;
  sideBottom: boolean;
  sideLeft: boolean;
  /** how it comes and goes, where the library says so: `closed` before it comes and while it goes, `enter` and `leave` as long as it takes, `transition` in both */
  closed: boolean;
  enter: boolean;
  leave: boolean;
  transition: boolean;
}

export const IDLE: PartState = { pressed: false, open: false, checked: false, indeterminate: false, active: false, on: false, highlighted: false, selected: false, placeholder: false, disabled: false, horizontal: false, vertical: false, sideTop: false, sideRight: false, sideBottom: false, sideLeft: false, closed: false, enter: false, leave: false, transition: false };

/** The attributes a web page has of a state, for a component of the project that is given them: `data-state="open"`. */
export function attributesOf({ open, checked, indeterminate, active, on, highlighted, placeholder, disabled }: Partial<PartState>): Record<`data-${string}`, string> {
  const states = [open === undefined ? null : open ? 'open' : 'closed', checked === undefined ? null : indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked', active === undefined ? null : active ? 'active' : 'inactive', on === undefined ? null : on ? 'on' : 'off'];
  const state = states.find((one) => one !== null);
  return { ...(state && { 'data-state': state }), ...(highlighted && { 'data-highlighted': '' }), ...(placeholder && { 'data-placeholder': '' }), ...(disabled && { 'data-disabled': '' }) };
}

export const onSide = (side: Side): Partial<PartState> => ({ sideTop: side === 'top', sideRight: side === 'right', sideBottom: side === 'bottom', sideLeft: side === 'left' });

export type HearState = (state: PartState) => void;

/** Tells the component around a part what the part is in, for the styles of other elements that ask (`group-data-[state=open]:…`). */
export function useTold(hear: HearState | undefined, state: PartState): void {
  const latest = useRef(hear);
  const said = Object.values(state).join();
  useLayoutEffect(() => {
    latest.current = hear;
  });
  // before the screen is drawn, and only when something changed
  useLayoutEffect(() => {
    latest.current?.(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [said]);
  useLayoutEffect(() => () => latest.current?.(IDLE), []);
}

/** The same for a part that is not always there. */
export function Told({ hear, state }: { hear: HearState; state: PartState }): null {
  useTold(hear, state);
  return null;
}

/** A value its owner holds (`value`), or one held here that starts as `start`. Either way `onChange` hears it change. */
export function useControlled<Value>(value: Value | undefined, start: Value, onChange?: (value: Value) => void): [Value, (next: Value) => void] {
  const [own, setOwn] = useState(start);
  const isHeld = value !== undefined;
  const current = isHeld ? value : own;
  const latest = useRef({ current, isHeld, onChange });
  useLayoutEffect(() => {
    latest.current = { current, isHeld, onChange };
  });
  const set = useCallback((next: Value) => {
    const now = latest.current;
    if (Object.is(now.current, next)) return;
    // an owner that says no without rendering is asked again at the next press: only its value counts, not what was asked
    if (!now.isHeld) {
      now.current = next;
      setOwn(next);
    }
    now.onChange?.(next);
  }, []);
  return [current, set];
}
