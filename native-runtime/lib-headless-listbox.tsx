import { createContext, use, type ReactNode } from 'react';
import { filled, Hanging, isSameBy, Opener, usePressed, type By, type ButtonBag, type Filled, type HangingProps, type HeadlessProps } from './lib-headless';
import { useField } from './lib-headless-field';
import { Part } from './lib-part';
import { Root, usePopup } from './lib-popup';
import { useControlled } from './lib-state';
import { Content } from './text-content';

/** Headless UI's Listbox: a button that shows what is chosen, and the options that hang on it. */

interface Chosen {
  value: unknown;
  multiple: boolean;
  disabled: boolean;
  has: (value: unknown) => boolean;
  /** chooses a value, or takes it back where several can be chosen */
  choose: (value: unknown) => void;
}

const Around = createContext<Chosen | null>(null);

export function useChosen(): Chosen {
  const chosen = use(Around);
  if (!chosen) throw new Error('An option stands outside its list');
  return chosen;
}

/** The type of one option of a value that may be a list of them. */
export type OneOf<Value> = Value extends readonly (infer One)[] ? One : Value;

export interface ListBag<Value> {
  open: boolean;
  disabled: boolean;
  value: Value;
}

export interface ListboxProps<Value> {
  children?: Filled<ListBag<Value>>;
  value?: Value;
  defaultValue?: Value;
  onChange?: (value: Value) => void;
  by?: By<NonNullable<OneOf<Value>>>;
  multiple?: boolean;
  disabled?: boolean;
  horizontal?: boolean;
}

export function Listbox<Value = string>({ children, value, defaultValue, onChange, by, multiple = false, disabled = false, horizontal: _horizontal }: ListboxProps<Value>): ReactNode {
  const [current, set] = useControlled<unknown>(value, defaultValue ?? (multiple ? [] : undefined), onChange as ((value: unknown) => void) | undefined);
  const list = multiple ? ((current ?? []) as readonly unknown[]) : [current];
  const same = (a: unknown, z: unknown): boolean => isSameBy(by as By<unknown> | undefined, a, z);
  const has = (one: unknown): boolean => list.some((other) => same(other, one));
  const choose = (one: unknown): void => set(!multiple ? one : has(one) ? list.filter((other) => !same(other, one)) : [...list, one]);
  return (
    <Root>
      <Around value={{ value: current, multiple, disabled, has, choose }}><Open bag={{ disabled, value: current as Value }}>{children}</Open></Around>
    </Root>
  );
}

function Open<Value>({ children, bag }: { children?: Filled<ListBag<Value>>; bag: Omit<ListBag<Value>, 'open'> }): ReactNode {
  return <Content>{filled(children, { ...bag, open: usePopup().open })}</Content>;
}

export function ListboxButton<Value = any>({ children, disabled, ...props }: HeadlessProps<ButtonBag & { value: Value }>): ReactNode {
  const list = useChosen();
  const field = useField();
  return <Opener aria-label={field.label} {...props} disabled={disabled ?? (list.disabled || field.disabled)}>{(bag) => filled(children, { ...bag, value: list.value as Value })}</Opener>;
}

export function ListboxOptions(props: HangingProps<{ open: boolean }>): ReactNode {
  return <Hanging hangs="listbox" {...props} bag={{ open: usePopup().open }} />;
}

export interface OptionBag {
  focus: boolean;
  /** the name the first version has for it */
  active: boolean;
  selected: boolean;
  disabled: boolean;
  selectedOption: boolean;
}

export function ListboxOption<Value = string>({ children, value, disabled, ...props }: HeadlessProps<OptionBag> & { value: Value }): ReactNode {
  const { has, choose, multiple } = useChosen();
  const { set } = usePopup();
  const [pressed, touches] = usePressed();
  const selected = has(value);
  const act = (): void => {
    choose(value);
    if (!multiple) set(false);
  };
  return <Part role="option" aria-selected={selected} {...props} {...touches} disabled={disabled} state={{ pressed, selected }} act={act}>{filled(children, { focus: pressed, active: pressed, selected, disabled: !!disabled, selectedOption: false })}</Part>;
}

/** The option that is chosen, shown in the button; `placeholder` while none is. */
export function ListboxSelectedOption({ options, placeholder }: { options: ReactNode; placeholder?: ReactNode }): ReactNode {
  const { value, multiple } = useChosen();
  const isEmpty = multiple ? !(value as readonly unknown[] | undefined)?.length : value == null;
  return isEmpty ? placeholder : options;
}
