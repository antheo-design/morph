import { createContext, use, type ReactNode } from 'react';
import { View } from 'react-native';
import { syntheticEvent, type EventHandler, type PressEvent, type SyntheticEvent } from './element-events';
import { Floating, Layer, Outside, Portal, type FloatingProps } from './lib-layer';
import { Root as PopupRoot, Trigger as PopupTrigger, usePopup, type ContentProps as PopupContentProps, type RootProps as PopupRootProps } from './lib-popup';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';
import { Content as Words } from './text-content';

/** Radix DropdownMenu, ContextMenu and Menubar. A submenu opens under the item that leads to it: a phone has no side. */

/** Closes every menu the item stands in. */
const Close = createContext<() => void>(() => undefined);

export function Root(props: PopupRootProps): ReactNode {
  return <PopupRoot {...props} />;
}

/** The Root of a context menu: a long press opens it. */
export function ContextRoot(props: PopupRootProps): ReactNode {
  return <PopupRoot {...props} by="hold" />;
}

export { Portal, PopupTrigger as Trigger };

export interface ContentProps extends PopupContentProps {
  loop?: boolean;
}

export function Content({ forceMount, onEscapeKeyDown, onPointerDownOutside, onInteractOutside, onOpenAutoFocus: _open, onCloseAutoFocus: _close, loop: _loop, children, align = 'center', ...props }: ContentProps): ReactNode {
  const popup = usePopup();
  if (!popup.isThere && !forceMount) return null;
  const leave = (kind: string, ...handlers: (EventHandler<SyntheticEvent<null>> | undefined)[]): void => {
    const event = syntheticEvent<null>(kind, null, null);
    for (const handler of handlers) handler?.(event);
    if (!event.defaultPrevented) popup.set(false);
  };
  return (
    <Layer onDismiss={() => leave('keydown', onEscapeKeyDown)}>
      <Outside onPress={() => leave('pointerdown', onPointerDownOutside, onInteractOutside)} />
      <Close value={() => popup.set(false)}>
        <Floating {...(props as FloatingProps)} state={{ open: popup.open }} stay={popup.stay} align={align} anchor={popup.anchor} role="menu">{children}</Floating>
      </Close>
    </Layer>
  );
}

export interface ItemProps extends PartProps {
  /** `event.preventDefault()` in it keeps the menu open */
  onSelect?: EventHandler<SyntheticEvent<null>>;
  textValue?: string;
}

function useSelect(onSelect: ItemProps['onSelect'], change?: () => void): (event: PressEvent) => void {
  const close = use(Close);
  return () => {
    change?.();
    const event = syntheticEvent<null>('select', null, null);
    onSelect?.(event);
    if (!event.defaultPrevented) close();
  };
}

export function Item({ onSelect, textValue: _text, ...props }: ItemProps): ReactNode {
  return <Part role="menuitem" {...props} act={useSelect(onSelect)} />;
}

const Checked = createContext<boolean | 'indeterminate'>(false);

export function CheckboxItem({ checked = false, onCheckedChange, onSelect, textValue: _text, children, ...props }: ItemProps & { checked?: boolean | 'indeterminate'; onCheckedChange?: (checked: boolean) => void }): ReactNode {
  const act = useSelect(onSelect, () => onCheckedChange?.(checked !== true));
  return (
    <Checked value={checked}>
      <Part role="menuitem" {...props} aria-checked={checked === 'indeterminate' ? 'mixed' : checked} state={{ checked: checked === true, indeterminate: checked === 'indeterminate' }} act={act}>{children}</Part>
    </Checked>
  );
}

const Radio = createContext<{ value: string | undefined; set: (value: string) => void } | null>(null);

export function RadioGroup({ value, onValueChange, children, ...props }: PartProps & { value?: string; onValueChange?: (value: string) => void }): ReactNode {
  const [current, set] = useControlled<string | undefined>(value, undefined, onValueChange as ((value: string | undefined) => void) | undefined);
  return (
    <Radio value={{ value: current, set }}>
      <Part role="radiogroup" {...props}>{children}</Part>
    </Radio>
  );
}

export function RadioItem({ value, onSelect, textValue: _text, children, ...props }: ItemProps & { value: string }): ReactNode {
  const group = use(Radio);
  const checked = group?.value === value;
  const act = useSelect(onSelect, () => group?.set(value));
  return (
    <Checked value={checked}>
      <Part role="menuitem" {...props} aria-checked={checked} state={{ checked }} act={act}>{children}</Part>
    </Checked>
  );
}

export function ItemIndicator({ forceMount, ...props }: PartProps & { forceMount?: boolean }): ReactNode {
  const checked = use(Checked);
  return checked || forceMount ? <Part {...props} state={{ checked: checked === true }} /> : null;
}

export function Label(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export function Group(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export function Separator(props: PartProps): ReactNode {
  return <Part role="separator" {...props} />;
}

const Below = createContext<{ open: boolean; set: (open: boolean) => void } | null>(null);

export function Sub({ children, open, defaultOpen = false, onOpenChange }: { children?: ReactNode; open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void }): ReactNode {
  const [shown, set] = useControlled(open, defaultOpen, onOpenChange);
  return (
    <Below value={{ open: shown, set }}>
      <View><Words>{children}</Words></View>
    </Below>
  );
}

export function SubTrigger({ textValue: _text, ...props }: PartProps & { textValue?: string }): ReactNode {
  const sub = use(Below);
  return <Part role="menuitem" {...props} aria-expanded={sub?.open} state={{ open: sub?.open }} act={() => sub?.set(!sub.open)} />;
}

export function SubContent({ forceMount, ...props }: PartProps & { forceMount?: boolean; sideOffset?: number; alignOffset?: number }): ReactNode {
  const sub = use(Below);
  const { sideOffset: _side, alignOffset: _align, ...rest } = props;
  return sub?.open || forceMount ? <Part role="menu" {...rest} state={{ open: true }} /> : null;
}

export function Arrow(_props: { className?: string }): ReactNode {
  return null;
}
