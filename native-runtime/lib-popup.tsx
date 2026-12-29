import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import type { HostInstance } from 'react-native';
import { syntheticEvent, type EventHandler, type SyntheticEvent } from './element-events';
import { Floating, Layer, Outside, Portal, useAnchor, type FloatingProps } from './lib-layer';
import type { Rect } from './lib-place';
import { joined, Part, type PartProps } from './lib-part';
import { useShown, type Shown } from './lib-shown';
import { useControlled } from './lib-state';

/** Radix Popover, Tooltip and HoverCard: content that hangs on a trigger. A finger opens it; a press outside closes it. */

interface Popup extends Shown {
  open: boolean;
  set: (open: boolean) => void;
  /** what a press does (`press`), or a long press (`hold`), where the web has a hover */
  by: 'press' | 'hold';
  anchor: Rect | null;
  hold: (node: HostInstance | null) => void;
  /** an Anchor was given, so the trigger is not what the content hangs on */
  anchored: { current: boolean };
}

const Around = createContext<Popup | null>(null);

export function usePopup(): Popup {
  const popup = use(Around);
  if (!popup) throw new Error('A part of a popover stands outside its Root');
  return popup;
}

export interface RootProps {
  children?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  delayDuration?: number;
  openDelay?: number;
  closeDelay?: number;
  by?: 'press' | 'hold';
}

export function Root({ children, open, defaultOpen = false, onOpenChange, by = 'press' }: RootProps): ReactNode {
  const [shown, set] = useControlled(open, defaultOpen, onOpenChange);
  const { anchor, measure } = useAnchor();
  const node = useRef<HostInstance | null>(null);
  const anchored = useRef(false);
  const hold = useCallback((next: HostInstance | null) => {
    node.current = next;
  }, []);
  // measured each time it opens, also when its owner opened it
  useLayoutEffect(() => {
    if (shown) measure(node.current);
  }, [shown, measure]);
  return <Around value={{ open: shown, set, by, anchor, hold, anchored, ...useShown(shown) }}>{children}</Around>;
}

export function Provider({ children }: { children?: ReactNode; delayDuration?: number; skipDelayDuration?: number; disableHoverableContent?: boolean }): ReactNode {
  return children;
}

export function Anchor({ ref, ...props }: PartProps): ReactNode {
  const { anchored, hold } = usePopup();
  anchored.current = true;
  const both = useMemo(() => joined(ref, hold), [ref, hold]);
  return <Part {...props} ref={both} />;
}

export function Trigger({ ref, ...props }: PartProps): ReactNode {
  const popup = usePopup();
  const toggle = (): void => popup.set(!popup.open);
  const press = popup.by === 'press';
  const { hold } = popup;
  const both = useMemo(() => joined(ref, hold), [ref, hold]);
  return <Part role="button" aria-expanded={popup.open} {...props} ref={popup.anchored.current ? ref : both} state={{ open: popup.open }} act={press ? toggle : undefined} hold={press ? undefined : toggle} />;
}

type Events = EventHandler<SyntheticEvent<null>>;

export { Portal };

export interface ContentProps extends Omit<FloatingProps, 'anchor' | 'state' | 'role'> {
  forceMount?: boolean;
  /** not to be seen. Its layer is over the whole screen here, so with nothing in it, it would only take the next press. */
  hidden?: boolean;
  onEscapeKeyDown?: Events;
  onPointerDownOutside?: Events;
  onInteractOutside?: Events;
  onOpenAutoFocus?: Events;
  onCloseAutoFocus?: Events;
}

export function Content({ forceMount, hidden, onEscapeKeyDown, onPointerDownOutside, onInteractOutside, onOpenAutoFocus: _open, onCloseAutoFocus: _close, ...props }: ContentProps): ReactNode {
  const popup = usePopup();
  if (hidden || (!popup.isThere && !forceMount)) return null;
  const leave = (kind: string, ...handlers: (Events | undefined)[]): void => {
    const event = syntheticEvent<null>(kind, null, null);
    for (const handler of handlers) handler?.(event);
    if (!event.defaultPrevented) popup.set(false);
  };
  return (
    <Layer onDismiss={() => leave('keydown', onEscapeKeyDown)}>
      <Outside onPress={() => leave('pointerdown', onPointerDownOutside, onInteractOutside)} />
      <Floating {...props} state={{ open: popup.open }} stay={popup.stay} anchor={popup.anchor} role={popup.by === 'hold' ? 'tooltip' : 'dialog'} />
    </Layer>
  );
}

export function Close(props: PartProps): ReactNode {
  const popup = usePopup();
  return <Part role="button" {...props} act={() => popup.set(false)} />;
}

/** The little arrow is not drawn. */
export function Arrow(_props: { className?: string; style?: unknown; width?: number; height?: number }): ReactNode {
  return null;
}
