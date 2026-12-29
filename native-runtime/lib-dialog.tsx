import { createContext, use, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { syntheticEvent, type EventHandler, type SyntheticEvent } from './element-events';
import { Layer, Outside } from './lib-layer';
import { viewProps } from './element-props';
import { Part, resolved, type PartProps } from './lib-part';
import { useLeaving, useShown, type Shown } from './lib-shown';
import { IDLE, Told, useControlled, type PartState } from './lib-state';
import { Content as Words, textOf } from './text-content';
import { PageText } from './text-scope';

/** Radix Dialog and AlertDialog on React Native's Modal. */

interface Dialog extends Shown {
  open: boolean;
  set: (open: boolean) => void;
  /** an alert is left only by one of its buttons */
  alert: boolean;
  /** neither the back button nor a press outside closes it (`dismissible={false}` of a drawer) */
  stays: boolean;
  /** what the content says to being left: the Portal and the Overlay around it ask here */
  asked: RefObject<Asked>;
}

interface Asked {
  onEscapeKeyDown?: Events;
  onPointerDownOutside?: Events;
  onInteractOutside?: Events;
}

const Around = createContext<Dialog | null>(null);
/** Tells a content the words of the Title in it, by which a screen reader calls the dialog. */
const Named = createContext<((title: string | undefined) => void) | null>(null);
/** The dialog whose Portal a content stands in, which has the layer already. */
const Ported = createContext<Dialog['asked'] | null>(null);

export function useDialog(): Dialog {
  const dialog = use(Around);
  if (!dialog) throw new Error('A part of a dialog stands outside its Root');
  return dialog;
}

export interface RootProps {
  children?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  alert?: boolean;
  stays?: boolean;
}

export function Root({ children, open, defaultOpen = false, onOpenChange, modal: _modal, alert = false, stays = false }: RootProps): ReactNode {
  const [shown, set] = useControlled(open, defaultOpen, onOpenChange);
  const asked = useRef<Asked>({});
  return <Around value={{ open: shown, set, alert, stays, asked, ...useShown(shown) }}>{children}</Around>;
}

/** The Root of an AlertDialog. */
export function AlertRoot(props: RootProps): ReactNode {
  return <Root {...props} alert />;
}

export function Trigger(props: PartProps): ReactNode {
  const { open, set } = useDialog();
  return <Part role="button" aria-expanded={open} {...props} state={{ open }} act={() => set(!open)} />;
}

export interface PortalProps {
  children?: ReactNode;
  forceMount?: boolean;
  container?: unknown;
  /** older versions drew a box here; kept so that callers type check */
  className?: string;
}

type Events = EventHandler<SyntheticEvent<null>>;

/** What a way out does, unless a handler of the content prevents it. */
function leave(dialog: Dialog, by: 'back' | 'outside'): void {
  const { onEscapeKeyDown, onPointerDownOutside, onInteractOutside } = dialog.asked.current;
  const event = syntheticEvent<null>(by === 'back' ? 'keydown' : 'pointerdown', null, null);
  for (const handler of by === 'back' ? [onEscapeKeyDown] : [onPointerDownOutside, onInteractOutside]) handler?.(event);
  if (!event.defaultPrevented && !dialog.stays) dialog.set(false);
}

/** The layer over the app, and what is under the content in it. */
function Over({ children }: { children?: ReactNode }): ReactNode {
  const dialog = useDialog();
  return (
    <Layer onDismiss={() => leave(dialog, 'back')}>
      {dialog.alert ? null : <Outside onPress={() => leave(dialog, 'outside')} />}
      {children}
    </Layer>
  );
}

export function Portal({ children, forceMount, container: _container, className: _className }: PortalProps): ReactNode {
  const dialog = useDialog();
  return dialog.isThere || forceMount ? <PageText><Ported value={dialog.asked}><Over>{children}</Over></Ported></PageText> : null;
}

export function Overlay({ style, state, onClick, ...props }: PartProps & { forceMount?: boolean; state?: Partial<PartState> }): ReactNode {
  const dialog = useDialog();
  const now = { ...state, open: dialog.open };
  const own = resolved(style, { ...IDLE, ...now }) as StyleProp<ViewStyle>;
  const kept = useLeaving(dialog.open, own, dialog.stay);
  if (!dialog.isThere && !props.forceMount) return null;
  // a child that is the overlay itself lets a press outside of what is in it through, to what closes the dialog
  const fill = [StyleSheet.absoluteFill, props.asChild ? { pointerEvents: 'box-none' as const } : null, own, kept];
  return <Part {...props} state={now} style={fill} accessible={false} onClick={onClick} act={dialog.alert ? undefined : () => leave(dialog, 'outside')} />;
}

export interface ContentProps extends PartProps {
  forceMount?: boolean;
  /** what it is in besides being open */
  state?: Partial<PartState>;
  /** the view it is drawn with, when that one moves */
  view?: { as: ComponentType<ViewProps>; props: Omit<ViewProps, 'style'>; style: unknown };
  onEscapeKeyDown?: Events;
  onPointerDownOutside?: Events;
  onInteractOutside?: Events;
  onOpenAutoFocus?: Events;
  onCloseAutoFocus?: Events;
}

export function Content({ children, style, textStyle, state, onState, view, forceMount, onEscapeKeyDown, onPointerDownOutside, onInteractOutside, onOpenAutoFocus: _open, onCloseAutoFocus: _close, moving, id, ref, asChild, ...props }: ContentProps): ReactNode {
  const dialog = useDialog();
  const { asked } = dialog;
  const ported = use(Ported) === asked;
  const screen = useWindowDimensions();
  const [title, setTitle] = useState<string>();
  useLayoutEffect(() => {
    asked.current = { onEscapeKeyDown, onPointerDownOutside, onInteractOutside };
  }, [asked, onEscapeKeyDown, onPointerDownOutside, onInteractOutside]);
  const now = { ...IDLE, ...state, open: dialog.open };
  const own = resolved(style, now) as StyleProp<ViewStyle>;
  const kept = useLeaving(dialog.open, own, dialog.stay);
  if (!dialog.isThere && !forceMount) return null;
  const Box = view?.as ?? moving?.View ?? View;
  const shared = {
    ref,
    id,
    role: dialog.alert ? ('alertdialog' as const) : ('dialog' as const),
    'aria-label': props['aria-label'] ?? title,
    'aria-modal': true,
    style: [{ maxHeight: screen.height }, own, view?.style as StyleProp<ViewStyle>, kept] as StyleProp<ViewStyle>,
  };
  const box = asChild ? (
    <Named value={setTitle}>
      <Part {...props} {...shared} state={now} textStyle={textStyle} onState={onState} asChild>
        {children}
      </Part>
    </Named>
  ) : (
    <Box {...viewProps(props)} {...shared} onStartShouldSetResponder={() => true} {...view?.props}>
      <Named value={setTitle}><Words style={resolved(textStyle, now)}>{children}</Words></Named>
      {onState ? <Told hear={onState} state={now} /> : null}
    </Box>
  );
  return ported ? box : <Over>{box}</Over>;
}

export function Title(props: PartProps): ReactNode {
  const name = use(Named);
  const words = props['aria-label'] ?? textOf(props.children);
  useLayoutEffect(() => {
    name?.(words);
    return () => name?.(undefined);
  }, [name, words]);
  return <Part role="heading" {...props} />;
}

export function Description(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export function Close(props: PartProps): ReactNode {
  const dialog = useDialog();
  return <Part role="button" {...props} act={() => dialog.set(false)} />;
}

export const Cancel = Close;
export const Action = Close;

// the names Radix also gives them
export { Root as Dialog, Trigger as DialogTrigger, Portal as DialogPortal, Overlay as DialogOverlay, Content as DialogContent, Title as DialogTitle, Description as DialogDescription, Close as DialogClose };
