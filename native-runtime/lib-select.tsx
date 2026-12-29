import { createContext, use, useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import { viewProps } from './element-props';
import { useLabelOf } from './form-scope';
import { Floating, Layer, Outside, Portal, useAnchor, type FloatingProps } from './lib-layer';
import { joined, Part, resolved, type PartProps } from './lib-part';
import { byAnchor, type Rect } from './lib-place';
import { useShown, type Shown } from './lib-shown';
import { IDLE, useControlled } from './lib-state';
import { Content as Words, textOf } from './text-content';
import { ScopedText } from './text-scope';

/** Radix Select: the trigger shows the chosen item's text, and the items are a list that hangs on it. */

interface Label {
  value: string;
  text: ReactNode;
}

interface Select extends Shown {
  value: string;
  choose: (value: string) => void;
  open: boolean;
  set: (open: boolean) => void;
  disabled: boolean;
  /** the text of the chosen item, once that item has said it */
  label: Label | null;
  /** an item says its text, until what it returns is called */
  show: (label: Label) => () => void;
  anchor: Rect | null;
  measure: (node: HostInstance | null) => void;
  hold: { current: HostInstance | null };
}

const Around = createContext<Select | null>(null);
const Chosen = createContext<{ value: string; selected: boolean; disabled: boolean } | null>(null);

function useSelect(): Select {
  const select = use(Around);
  if (!select) throw new Error('A part of a select stands outside its Root');
  return select;
}

export interface RootProps {
  children?: ReactNode;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  required?: boolean;
  name?: string;
}

export function Root({ children, value, defaultValue = '', onValueChange, open, defaultOpen = false, onOpenChange, disabled = false }: RootProps): ReactNode {
  const [current, choose] = useControlled(value, defaultValue, onValueChange);
  const [shown, set] = useControlled(open, defaultOpen, onOpenChange);
  const [label, setLabel] = useState<Label | null>(null);
  const show = useCallback((next: Label) => {
    setLabel(next);
    return () => setLabel((old) => (old === next ? null : old));
  }, []);
  const { anchor, measure } = useAnchor();
  const [hold] = useState<{ current: HostInstance | null }>(() => ({ current: null }));
  useLayoutEffect(() => {
    if (shown) measure(hold.current);
  }, [shown, measure, hold]);
  return <Around value={{ value: current, choose, open: shown, set, disabled, label, show, anchor, measure, hold, ...useShown(shown) }}>{children}</Around>;
}

export function Trigger({ ref, ...props }: PartProps): ReactNode {
  const select = useSelect();
  const { hold } = select;
  const both = useMemo(() => joined(ref, hold), [ref, hold]);
  const named = useLabelOf(props.id);
  const label = props['aria-label'] ?? named;
  // a name is read in the place of the words inside, which say what is chosen
  const chosen = label && select.label?.value === select.value ? textOf(select.label?.text) : undefined;
  return <Part role="combobox" aria-expanded={select.open} aria-valuetext={chosen} {...props} aria-label={label} ref={both} disabled={props.disabled || select.disabled} state={{ open: select.open, placeholder: !select.value }} act={() => select.set(!select.open)} />;
}

export function Value({ placeholder, children, ...props }: PartProps & { placeholder?: ReactNode }): ReactNode {
  const { value, label } = useSelect();
  // a value that no item has shows nothing, as in a browser
  const chosen = label?.value === value ? label.text : null;
  return <Part {...props}>{children ?? <ScopedText numberOfLines={1}>{value ? chosen : placeholder}</ScopedText>}</Part>;
}

export function Icon(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export { Portal };

export function Content({ children, position: _position, onEscapeKeyDown: _escape, onPointerDownOutside: _down, onCloseAutoFocus: _focus, align = 'start', ...props }: Omit<FloatingProps, 'anchor'> & { position?: 'item-aligned' | 'popper'; onEscapeKeyDown?: unknown; onPointerDownOutside?: unknown; onCloseAutoFocus?: unknown }): ReactNode {
  const select = useSelect();
  // while it is closed the items are still there, out of sight, so that the chosen one can say what its text is
  if (!select.isThere) return <View style={{ display: 'none' }} aria-hidden><Words>{children}</Words></View>;
  return (
    <Layer onDismiss={() => select.set(false)}>
      <Outside onPress={() => select.set(false)} />
      <Floating {...props} state={{ open: select.open }} stay={select.stay} align={align} anchor={select.anchor} role="listbox">{children}</Floating>
    </Layer>
  );
}

export function Viewport({ children, style, textStyle, asChild: _child, ...props }: PartProps): ReactNode {
  const { anchor } = useSelect();
  const own = StyleSheet.flatten(resolved(style, IDLE) as StyleProp<ViewStyle>);
  // Radix lets it grow to what the list is high, whatever height it is given
  const sized = byAnchor(own, anchor, useWindowDimensions(), 'bottom');
  return (
    <ScrollView {...viewProps(props)} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={[own, sized, { height: undefined }]}>
      <Words style={resolved(textStyle, IDLE)}>{children}</Words>
    </ScrollView>
  );
}

export function Item({ value, children, textValue: _text, disabled = false, ...props }: PartProps & { value: string; textValue?: string }): ReactNode {
  const select = useSelect();
  const selected = select.value === value;
  const choose = (): void => {
    select.choose(value);
    select.set(false);
  };
  return (
    <Chosen value={{ value, selected, disabled }}>
      <Part role="menuitem" aria-selected={selected} {...props} disabled={disabled} state={{ selected, checked: selected }} act={choose}>{children}</Part>
    </Chosen>
  );
}

export function ItemText({ children, ...props }: PartProps): ReactNode {
  const { show } = useSelect();
  const item = use(Chosen);
  const selected = item?.selected ?? false;
  const value = item?.value ?? '';
  useLayoutEffect(() => (selected ? show({ value, text: children }) : undefined), [selected, value, children, show]);
  return <Part {...props}>{children}</Part>;
}

export function ItemIndicator(props: PartProps): ReactNode {
  return use(Chosen)?.selected ? <Part {...props} /> : null;
}

export function Group(props: PartProps): ReactNode {
  return <Part {...props} />;
}

function Label_(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export { Label_ as Label };

export function Separator(props: PartProps): ReactNode {
  return <Part role="separator" {...props} />;
}

/** A list scrolls by the finger, so the buttons that scroll it are not there. */
export function ScrollUpButton(_props: PartProps): ReactNode {
  return null;
}

export function ScrollDownButton(_props: PartProps): ReactNode {
  return null;
}

export function Arrow(_props: { className?: string }): ReactNode {
  return null;
}

// the names Radix also gives them
export { Root as Select, Trigger as SelectTrigger, Value as SelectValue, Icon as SelectIcon, Portal as SelectPortal, Content as SelectContent, Viewport as SelectViewport, Item as SelectItem, ItemText as SelectItemText, ItemIndicator as SelectItemIndicator, Group as SelectGroup, Label_ as SelectLabel, Separator as SelectSeparator, ScrollUpButton as SelectScrollUpButton, ScrollDownButton as SelectScrollDownButton, Arrow as SelectArrow };
