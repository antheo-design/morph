import { useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Modal, Pressable, StyleSheet, View, type HostInstance, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { press, syntheticEvent, withFields, type EventHandler, type PressEvent, type PressHandler, type SyntheticEvent } from './element-events';
import { viewProps } from './element-props';
import type { ElementAttributes } from './element-types';
import { DialogAround } from './form-scope';
import { Content } from './text-content';

/** What a ref to a `<dialog>` gives. */
export interface DialogElement {
  open: boolean;
  returnValue: string;
  show(): void;
  showModal(): void;
  close(returnValue?: string): void;
  /** all 0 while it is closed, as in a browser */
  getBoundingClientRect(): ReturnType<HostInstance['getBoundingClientRect']>;
  contains(node: HostInstance | DialogElement | null): boolean;
  /** its box while it is open: what `animate()` moves and draws */
  readonly node: HostInstance | null;
  readonly isConnected: boolean;
  setNativeProps(props: Parameters<HostInstance['setNativeProps']>[0]): void;
}

export type DialogEvent = SyntheticEvent<DialogElement>;

export interface DialogAttributes extends ElementAttributes {
  /** shown in its place, not over the screen: that is what `ref.current.showModal()` does */
  open?: boolean;
  /** the back button of Android, as the Escape key on the web */
  onCancel?: EventHandler<DialogEvent>;
  onClose?: EventHandler<DialogEvent>;
}

export interface DialogProps extends DialogAttributes {
  ref?: Ref<DialogElement>;
  textStyle?: StyleProp<TextStyle>;
  /** what is over the screen behind it (`::backdrop`) */
  backdropStyle?: StyleProp<ViewStyle>;
}

/** A `<dialog>`. Opened with `showModal()` it stands over the whole screen; with `open` or `show()`, in its place. */
export function Dialog({ ref, open: asked = false, onClick, onCancel, onClose, children, style, textStyle, backdropStyle, ...props }: DialogProps): ReactNode {
  const [shown, setShown] = useState<'closed' | 'open' | 'modal'>(asked ? 'open' : 'closed');
  const [before, setBefore] = useState(asked);
  if (before !== asked) {
    setBefore(asked);
    setShown(asked ? 'open' : 'closed');
  }
  const box = useRef<HostInstance>(null);
  // `showModal(); animate(…)`: the first frame is told before the box is there
  const told = useRef<Parameters<HostInstance['setNativeProps']>[0] | null>(null);
  const hold = useCallback((node: HostInstance | null) => {
    box.current = node;
    if (node && told.current) node.setNativeProps(told.current);
    if (!node) told.current = null;
  }, []);
  const latest = useRef({ shown, onClose });
  useLayoutEffect(() => {
    latest.current = { shown, onClose };
  });
  const element = useMemo<DialogElement>(() => {
    const put = (next: 'closed' | 'open' | 'modal'): void => {
      latest.current.shown = next;
      setShown(next);
    };
    const dialog: DialogElement = {
      returnValue: '',
      get open() {
        return latest.current.shown !== 'closed';
      },
      set open(value) {
        put(value ? 'open' : 'closed');
      },
      show: () => put('open'),
      showModal: () => put('modal'),
      close(returnValue) {
        if (latest.current.shown === 'closed') return;
        if (returnValue !== undefined) dialog.returnValue = returnValue;
        put('closed');
        latest.current.onClose?.(syntheticEvent('close', dialog, null));
      },
      getBoundingClientRect: () => box.current?.getBoundingClientRect() ?? new DOMRect(),
      get node() {
        return box.current;
      },
      get isConnected() {
        return latest.current.shown !== 'closed';
      },
      setNativeProps(props) {
        told.current = props;
        box.current?.setNativeProps(props);
      },
      contains: (node) => node === dialog || (!!node && !!box.current?.contains(node as HostInstance)),
    };
    return dialog;
  }, []);
  useImperativeHandle(ref, () => element, [element]);
  if (shown === 'closed') return null;

  const cancel = (): void => {
    const event = syntheticEvent('cancel', element, null);
    onCancel?.(event);
    if (!event.defaultPrevented) element.close();
  };
  // a press beside the dialog is, on the web, a click on the dialog itself
  const beside = (event: PressEvent): unknown => onClick?.(withFields(event, { target: element, currentTarget: element }) as unknown as PressEvent);
  const inside: PressHandler | undefined = onClick && ((event) => onClick(withFields(event, { currentTarget: element }) as unknown as PressEvent));
  const content = (
    <Pressable role="dialog" accessible={false} aria-modal={shown === 'modal'} {...viewProps(props)} ref={hold} onPress={press(inside)} style={style}>
      <DialogAround value={(value) => element.close(value)}><Content style={textStyle}>{children}</Content></DialogAround>
    </Pressable>
  );
  if (shown === 'open') return content;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={cancel}>
      <View style={styles.screen}>
        <Pressable accessible={false} style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]} onPress={press(beside)} />
        {content}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  backdrop: { backgroundColor: 'rgba(0, 0, 0, 0.1)' },
});
