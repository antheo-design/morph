import { createContext, use, useLayoutEffect, type ReactNode } from 'react';
import { useLabelled } from './lib-control';
import { filled, isSameBy, UNTOUCHED, usePressed, type By, type HeadlessProps } from './lib-headless';
import { useField } from './lib-headless-field';
import { Part } from './lib-part';
import { useControlled } from './lib-state';

/** Headless UI's Switch, Checkbox and RadioGroup, drawn as they are written. */

export interface ControlBag {
  checked: boolean;
  indeterminate: boolean;
  active: boolean;
  hover: boolean;
  focus: boolean;
  autofocus: boolean;
  disabled: boolean;
  changing: boolean;
}

export interface ControlProps extends HeadlessProps<ControlBag> {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  indeterminate?: boolean;
  role?: 'switch' | 'checkbox';
}

function Control({ checked, defaultChecked = false, onChange, indeterminate = false, children, disabled, id, role, ...props }: ControlProps): ReactNode {
  const field = useField();
  const [current, set] = useControlled(checked, defaultChecked, onChange);
  const [pressed, touches] = usePressed();
  const isOff = disabled ?? field.disabled;
  const toggle = (): void => set(!current);
  const label = useLabelled(id, () => !isOff && toggle());
  useLayoutEffect(() => {
    field.act.current = isOff ? null : toggle;
  });
  const bag = { ...UNTOUCHED, checked: current, indeterminate, active: pressed, disabled: isOff, changing: false };
  return (
    <Part role={role} aria-label={field.label ?? label} {...props} {...touches} id={id} disabled={isOff} aria-checked={indeterminate ? 'mixed' : current} state={{ checked: current, indeterminate, pressed }} act={toggle}>
      {filled(children, bag)}
    </Part>
  );
}

export function Switch(props: Omit<ControlProps, 'indeterminate' | 'role'>): ReactNode {
  return <Control role="switch" {...props} />;
}

export function Checkbox(props: Omit<ControlProps, 'role'>): ReactNode {
  return <Control role="checkbox" {...props} />;
}

interface Group {
  value: unknown;
  set: (value: unknown) => void;
  same: (a: unknown, z: unknown) => boolean;
  disabled: boolean;
}

const Around = createContext<Group | null>(null);

export interface RadioGroupProps<Value> extends HeadlessProps<{ value: Value }> {
  value?: Value;
  defaultValue?: Value;
  onChange?: (value: Value) => void;
  by?: By<NonNullable<Value>>;
}

export function RadioGroup<Value = string>({ value, defaultValue, onChange, by, disabled = false, children, ...props }: RadioGroupProps<Value>): ReactNode {
  const [current, set] = useControlled<unknown>(value, defaultValue, onChange as ((value: unknown) => void) | undefined);
  const same = (a: unknown, z: unknown): boolean => isSameBy(by as By<unknown> | undefined, a, z);
  return <Around value={{ value: current, set, same, disabled }}><Part role="radiogroup" {...props}>{filled(children, { value: current as Value })}</Part></Around>;
}

export function Radio<Value = string>({ value, disabled, children, id, ...props }: HeadlessProps<Omit<ControlBag, 'indeterminate' | 'changing'>> & { value: Value }): ReactNode {
  const group = use(Around);
  const field = useField();
  const checked = group ? group.same(group.value, value) : false;
  const isOff = disabled ?? (group?.disabled || field.disabled);
  const choose = (): void => group?.set(value);
  const label = useLabelled(id, () => !isOff && choose());
  useLayoutEffect(() => {
    field.act.current = isOff ? null : choose;
  });
  return <Part role="radio" aria-label={field.label ?? label} {...props} id={id} disabled={isOff} aria-checked={checked} state={{ checked }} act={choose}>{filled(children, { ...UNTOUCHED, checked, active: false, disabled: isOff })}</Part>;
}

/** The name the first version has for it: a box with its own label and description. */
export const RadioGroupOption = Radio;
