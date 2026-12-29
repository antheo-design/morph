import { createContext, use, useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { viewProps } from './element-props';
import { Closer, filled, type Comes, type HeadlessProps } from './lib-headless';
import { Coming } from './lib-headless-transition';
import { Layer } from './lib-layer';
import { Part, resolved } from './lib-part';
import { useOwner, usePhases, type Heard, type Owner } from './lib-phases';
import { IDLE, useTold } from './lib-state';
import { Content, textOf } from './text-content';
import { PageText } from './text-scope';

/** Headless UI's Dialog on React Native's Modal: a layer over the app, which closes when the back button or what is around its panel is pressed. */

interface Dialog {
  close: () => void;
  /** there is a panel, so a press beside it is one outside */
  panel: RefObject<boolean>;
  name: (title: string | undefined) => void;
}

const Around = createContext<Dialog | null>(null);

export interface DialogProps extends HeadlessProps<{ open: boolean }>, Comes {
  open?: boolean;
  onClose: (open: false) => void;
}

export function Dialog({ open, appear, ...props }: DialogProps): ReactNode {
  const around = use(Coming);
  const own = useOwner(props.static || (open ?? around?.open ?? false), appear);
  // one in a Transition of its own comes and goes with that
  const owner = open === undefined && around ? around : own;
  return owner.isThere || props.unmount === false ? <Coming value={owner}><Open {...props} owner={owner} /></Coming> : null;
}

function Open({ children, onClose, owner, transition = false, static: _static, unmount: _unmount, beforeEnter, afterEnter, beforeLeave, afterLeave, style, textStyle, moving, role = 'dialog', id, ref, onState, asChild: _asChild, ...props }: Omit<DialogProps, 'open' | 'appear'> & { owner: Owner }): ReactNode {
  const state = { ...IDLE, ...usePhases(owner, transition, (now) => resolved(style, { ...IDLE, ...now }), { beforeEnter, afterEnter, beforeLeave, afterLeave }) };
  useTold(onState, state);
  const [title, name] = useState<string>();
  const panel = useRef(false);
  const latest = useRef(onClose);
  latest.current = onClose;
  const close = useCallback(() => latest.current(false), []);
  if (!owner.isThere) return null;
  const Box = moving?.View ?? View;
  return (
    <Layer onDismiss={close}>
      <PageText>
        <Box
          {...viewProps(props)}
          id={id}
          ref={ref}
          role={role as 'dialog' | 'alertdialog'}
          aria-label={props['aria-label'] ?? title}
          aria-modal
          onStartShouldSetResponder={() => true}
          onResponderRelease={() => {
            if (panel.current && owner.open) close();
          }}
          style={[resolved(style, state) as StyleProp<ViewStyle>, StyleSheet.absoluteFill, { margin: 0 }]}
        >
          <Around value={{ close, panel, name }}><Closer value={close}><Content style={resolved(textStyle, state)}>{filled(children, { open: owner.open })}</Content></Closer></Around>
        </Box>
      </PageText>
    </Layer>
  );
}

function useDialog(): Dialog {
  const dialog = use(Around);
  if (!dialog) throw new Error('A part of a dialog stands outside <Dialog>');
  return dialog;
}

interface PieceProps extends HeadlessProps<{ open: boolean }>, Heard {
  transition?: boolean;
  /** it takes the presses on it for itself */
  holds?: boolean;
}

function Piece({ children, transition = false, holds = false, beforeEnter, afterEnter, beforeLeave, afterLeave, style, ...props }: PieceProps): ReactNode {
  const owner = use(Coming);
  if (!owner) throw new Error('A part of a dialog stands outside <Dialog>');
  const state = usePhases(owner, transition, (now) => resolved(style, { ...IDLE, ...now }), { beforeEnter, afterEnter, beforeLeave, afterLeave });
  return <Part {...props} {...(holds && { onClick: () => undefined, accessible: false })} style={style} state={state}>{filled(children, { open: owner.open })}</Part>;
}

export function DialogPanel(props: Omit<PieceProps, 'holds'>): ReactNode {
  const { panel } = useDialog();
  useLayoutEffect(() => {
    panel.current = true;
    return () => void (panel.current = false);
  }, [panel]);
  return <Piece {...props} holds />;
}

/** What is behind the panel. A press on it is one outside. */
export function DialogBackdrop(props: Omit<PieceProps, 'holds'>): ReactNode {
  return <Piece {...props} />;
}

export function DialogTitle({ children, ...props }: HeadlessProps<{ open: boolean }>): ReactNode {
  const { name } = useDialog();
  const inside = filled(children, { open: true });
  const words = textOf(inside);
  useLayoutEffect(() => {
    name(words || undefined);
    return () => name(undefined);
  }, [name, words]);
  return <Part role="heading" {...props}>{inside}</Part>;
}

