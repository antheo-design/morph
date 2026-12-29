import { createContext, use, useLayoutEffect, useState, type ReactNode, type Ref } from 'react';
import type { ColorValue, StyleProp, TextStyle } from 'react-native';
import type { ChangeHandler } from './form-field';
import { TextField } from './form-text';
import { filled, Hanging, isSameBy, Opener, usePressed, type By, type ButtonBag, type Filled, type HangingProps, type HeadlessProps } from './lib-headless';
import { useField } from './lib-headless-field';
import type { ListBag, OneOf, OptionBag } from './lib-headless-listbox';
import { joined, Part, resolved, type PartProps } from './lib-part';
import { Root, usePopup } from './lib-popup';
import { IDLE, useControlled } from './lib-state';
import { Content } from './text-content';

/** Headless UI's Combobox: a field to type in, over the options that fit. */

interface Combobox {
  value: unknown;
  disabled: boolean;
  multiple: boolean;
  immediate: boolean;
  /** what was typed since the list opened; null when nothing was */
  typed: string | null;
  type: (text: string | null) => void;
  has: (value: unknown) => boolean;
  choose: (value: unknown) => void;
  clear: () => void;
}

const Around = createContext<Combobox | null>(null);

function useCombobox(): Combobox {
  const combobox = use(Around);
  if (!combobox) throw new Error('A part of a combobox stands outside <Combobox>');
  return combobox;
}

export interface ComboboxProps<Value> {
  children?: Filled<ListBag<Value>>;
  value?: Value;
  defaultValue?: Value;
  onChange?: (value: any) => void;
  onClose?: () => void;
  by?: By<NonNullable<OneOf<Value>>>;
  multiple?: boolean;
  disabled?: boolean;
  immediate?: boolean;
  /** an empty field chooses nothing */
  nullable?: boolean;
}

export function Combobox<Value = string>({ onClose, ...props }: ComboboxProps<Value>): ReactNode {
  return <Root onOpenChange={(open) => (open ? undefined : onClose?.())}><Values {...props} /></Root>;
}

function Values<Value>({ children, value, defaultValue, onChange, by, multiple = false, disabled = false, immediate = false, nullable = false }: ComboboxProps<Value>): ReactNode {
  const { open } = usePopup();
  const [current, set] = useControlled<unknown>(value, defaultValue ?? (multiple ? [] : null), onChange);
  const [typed, type] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!open) type(null);
  }, [open]);
  const list = multiple ? ((current ?? []) as readonly unknown[]) : [current];
  const same = (a: unknown, z: unknown): boolean => isSameBy(by as By<unknown> | undefined, a, z);
  const has = (one: unknown): boolean => list.some((other) => same(other, one));
  const choose = (one: unknown): void => set(!multiple ? one : has(one) ? list.filter((other) => !same(other, one)) : [...list, one]);
  const clear = (): void => {
    if (nullable && !multiple) set(null);
  };
  return <Around value={{ value: current, disabled, multiple, immediate, typed, type, has, choose, clear }}><Content>{filled(children, { open, disabled, value: current as Value })}</Content></Around>;
}

export interface ComboboxInputProps<Value> extends Omit<PartProps, 'onChange' | 'ref'> {
  onChange?: ChangeHandler;
  ref?: Ref<any>;
  displayValue?: (value: Value) => string;
  placeholder?: string;
  placeholderTextColor?: ColorValue;
  autoFocus?: boolean;
}

export function ComboboxInput<Value = any>({ displayValue, onChange, placeholder, placeholderTextColor, autoFocus, style, disabled, ref, onFocus: _focus, onBlur: _blur, ...props }: ComboboxInputProps<Value>): ReactNode {
  const box = useCombobox();
  const field = useField();
  const { open, set, hold } = usePopup();
  const isOff = disabled ?? (box.disabled || field.disabled);
  const said = displayValue ? displayValue(box.value as Value) : typeof box.value === 'string' ? box.value : '';
  return (
    <TextField
      id={props.id}
      ref={joined(ref, hold)}
      role="combobox"
      aria-label={props['aria-label'] ?? field.label ?? placeholder}
      aria-expanded={open}
      value={box.typed ?? said ?? ''}
      onChange={(event) => {
        const text = String(event.target.value);
        box.type(text);
        if (!text) box.clear();
        set(true);
        onChange?.(event);
      }}
      onFocus={() => {
        if (box.immediate) set(true);
      }}
      placeholder={placeholder}
      placeholderTextColor={placeholderTextColor}
      autoFocus={autoFocus}
      disabled={!!isOff}
      autoCapitalize="none"
      style={resolved(style, { ...IDLE, open, disabled: !!isOff }) as StyleProp<TextStyle>}
    />
  );
}

export function ComboboxButton<Value = any>({ children, disabled, ...props }: HeadlessProps<ButtonBag & { value: Value }>): ReactNode {
  const { value, disabled: isOff } = useCombobox();
  return <Opener {...props} disabled={disabled ?? isOff}>{(bag) => filled(children, { ...bag, value: value as Value })}</Opener>;
}

export function ComboboxOptions(props: HangingProps<{ open: boolean }>): ReactNode {
  return <Hanging hangs="listbox" {...props} bag={{ open: usePopup().open }} />;
}

export function ComboboxOption<Value = string>({ children, value, disabled, ...props }: HeadlessProps<OptionBag> & { value: Value; order?: number }): ReactNode {
  const { has, choose, multiple } = useCombobox();
  const { set } = usePopup();
  const [pressed, touches] = usePressed();
  const selected = has(value);
  const act = (): void => {
    choose(value);
    if (!multiple) set(false);
  };
  return <Part role="option" aria-selected={selected} {...props} {...touches} disabled={disabled} state={{ pressed, selected }} act={act}>{filled(children, { focus: pressed, active: pressed, selected, disabled: !!disabled, selectedOption: false })}</Part>;
}
