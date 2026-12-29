import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';
import { Pressable } from 'react-native';
import { Floating, Layer, Outside, type FloatingProps } from './lib-layer';
import type { Align, Side } from './lib-place';
import { joined, Part, resolved, type PartProps } from './lib-part';
import { useOwner, usePhases, type Heard } from './lib-phases';
import { usePopup } from './lib-popup';
import { IDLE } from './lib-state';
import { Content } from './text-content';
import { PageText } from './text-scope';

/** What the parts of Headless UI have in common. */

/** Children that may be a function of what the part is in. */
export type Filled<Bag> = ReactNode | ((bag: Bag) => ReactNode);
export const filled = <Bag,>(children: Filled<Bag>, bag: Bag): ReactNode => (typeof children === 'function' ? children(bag) : children);

export type HeadlessProps<Bag = object> = Omit<PartProps, 'children' | 'onChange'> & { children?: Filled<Bag> };

/** What never happens to a part that is touched. */
export const UNTOUCHED = { hover: false, focus: false, autofocus: false } as const;

/** Closes what stands around it. */
export const Closer = createContext<() => void>(() => undefined);
export const useClose = (): (() => void) => use(Closer);

/** A finger on something, for a render function that asks (`active`, `focus`). */
export function usePressed(): [boolean, { onPressIn: () => void; onPressOut: () => void }] {
  const [pressed, setPressed] = useState(false);
  return [pressed, useMemo(() => ({ onPressIn: () => setPressed(true), onPressOut: () => setPressed(false) }), [])];
}

export interface ButtonBag {
  open: boolean;
  active: boolean;
  hover: boolean;
  focus: boolean;
  autofocus: boolean;
  disabled: boolean;
  close: () => void;
}

/** A button that opens and closes what hangs on it. */
export function Opener({ children, ref, autoFocus: _focus, ...props }: HeadlessProps<ButtonBag> & { autoFocus?: boolean }): ReactNode {
  const popup = usePopup();
  const { open, hold, set } = popup;
  const both = useMemo(() => joined(ref, hold), [ref, hold]);
  const bag = { ...UNTOUCHED, open, active: open, disabled: !!props.disabled, close: () => set(false) };
  return <Part role="button" aria-expanded={open} {...props} ref={both} state={{ open }} act={() => set(!open)}>{filled(children, bag)}</Part>;
}

/** Where something hangs: `bottom end`, or the same with distances. */
export type AnchorTo = `${'top' | 'bottom' | 'left' | 'right' | 'selection'}${'' | ' start' | ' end'}`;
export type AnchorProps = false | AnchorTo | Partial<{ to: AnchorTo; gap: number | string; offset: number | string; padding: number | string }>;

const inPoints = (length: number | string | undefined): number | undefined => {
  const points = typeof length === 'string' ? Number.parseFloat(length) * (/rem$/.test(length) ? 16 : 1) : length;
  return Number.isFinite(points) ? points : undefined;
};

/** How a part is shown and taken away. */
export interface Comes extends Heard {
  /** it plays how it comes and goes, by the styles of its states */
  transition?: boolean;
  appear?: boolean;
  /** it stays there out of sight when it is closed */
  unmount?: boolean;
  /** it is always shown */
  static?: boolean;
}

export interface HangingProps<Bag> extends HeadlessProps<Bag>, Comes {
  /** whether it is there, instead of what its button says */
  show?: boolean;
  anchor?: AnchorProps;
  /** distances that classes say (`[--anchor-gap:8px]`) */
  gap?: number;
  offset?: number;
  padding?: number;
  modal?: boolean;
  hangs?: 'menu' | 'listbox' | 'dialog';
}

// far past the edges of any screen
const REACH = { position: 'absolute', top: -4000, bottom: -4000, left: -4000, right: -4000 } as const;

/**
 * What a button opens. With `anchor` it is in a layer over the app, beside the button; without, it stands where it is
 * written, as on the web, over a layer that takes the presses outside.
 */
export function Hanging<Bag extends object>({ children, show, anchor, gap, offset, padding, hangs, transition = false, appear, unmount = true, static: always, beforeEnter, afterEnter, beforeLeave, afterLeave, style, textStyle, moving, ref, modal: _modal, bag, ...props }: HangingProps<Bag> & { bag: Bag }): ReactNode {
  const popup = usePopup();
  const owner = useOwner(always || (show ?? popup.open), appear);
  const state = usePhases(owner, transition, (now) => resolved(style, { ...IDLE, ...now }), { beforeEnter, afterEnter, beforeLeave, afterLeave });
  const { set } = popup;
  const close = useCallback(() => set(false), [set]);
  if (!owner.isThere && unmount) return null;
  const inside = <Closer value={close}><Content>{filled(children, bag)}</Content></Closer>;
  if (!anchor || !owner.isThere) {
    return (
      <>
        {popup.open ? <Pressable accessible={false} style={REACH} onPress={close} /> : null}
        <Part role={hangs === 'listbox' ? 'list' : hangs} {...props} ref={ref} moving={moving} style={style} textStyle={textStyle} state={state} hidden={!owner.isThere}>{inside}</Part>
      </>
    );
  }
  const { to = 'bottom', ...far } = typeof anchor === 'string' ? { to: anchor } : anchor;
  const [side = 'bottom', align = 'center'] = to.split(' ') as [Side | 'selection', Align?];
  const { asChild: _asChild, hidden: _hidden, onClick: _click, ...rest } = props;
  return (
    <Layer onDismiss={close}>
      <Outside onPress={close} />
      <PageText>
        <Floating
          {...(rest as Omit<FloatingProps, 'anchor'>)}
          ref={ref}
          role={hangs}
          moving={moving}
          style={style}
          textStyle={textStyle}
          state={state}
          anchor={popup.anchor}
          side={side === 'selection' ? 'bottom' : side}
          align={side === 'selection' ? 'start' : align}
          sideOffset={gap ?? inPoints((far as { gap?: number | string }).gap)}
          alignOffset={offset ?? inPoints((far as { offset?: number | string }).offset)}
          collisionPadding={padding ?? inPoints((far as { padding?: number | string }).padding)}
        >
          {inside}
        </Floating>
      </PageText>
    </Layer>
  );
}

/** A box around some parts, with nothing to tell. */
export function Box(props: PartProps): ReactNode {
  return <Part {...props} />;
}

/** Whether two values are the same one, by a name in both or as a function says. */
export type By<Value> = (Value extends object ? keyof Value & string : never) | ((a: Value, z: Value) => boolean) | string;
export function isSameBy<Value>(by: By<Value> | undefined, a: Value, z: Value): boolean {
  if (typeof by === 'function') return by(a, z);
  if (by && a && z && typeof a === 'object' && typeof z === 'object') return (a as Record<string, unknown>)[by] === (z as Record<string, unknown>)[by];
  return Object.is(a, z);
}

