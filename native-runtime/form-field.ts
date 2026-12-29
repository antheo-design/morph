import { use, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { EventHandler, SyntheticEvent } from './element-events';
import { attach } from './element-ref';
import { addControl, Disabled, Form, LabelAround, useLabelOf, type FieldElement, type FieldRef, type FormEntry } from './form-scope';

/** A change as the browser reports it: `event.target.value`, `event.target.checked`, `event.target.name`. */
export type ChangeEvent = SyntheticEvent<FieldElement>;
export type ChangeHandler = EventHandler<ChangeEvent>;

/** What a kind of field gives to be one: its value and what can be done to it. The rest of a field is the same for all. */
export interface FieldParts {
  id?: string;
  name?: string;
  type: string;
  disabled?: boolean;
  /** the value as the browser's `value` has it */
  read(): string;
  write(value: string): void;
  entries(): FormEntry[];
  reset(): void;
  problem(): string | null;
  /** what a press on its label does, and `click()` */
  press(): void;
  focus?(): void;
  /** more of what the element has for this kind: `checked`, `files`, `select()` */
  element?: PropertyDescriptorMap;
}

/**
 * Makes a native view the field of a form: known to the form and the label around it, disabled with its fieldset, and
 * its ref holding what a browser's field has.
 */
export function useField(parts: FieldParts, ref: FieldRef | undefined): { ref: (node: FieldElement | null) => (() => void) | undefined; element(): FieldElement; disabled: boolean; label: string | undefined; submit(): void } {
  const form = use(Form);
  const label = use(LabelAround);
  const named = useLabelOf(parts.id);
  const disabled = use(Disabled) || !!parts.disabled;
  const node = useRef<FieldElement>(null);
  const latest = useRef(parts);
  const around = useRef(form);
  useLayoutEffect(() => {
    latest.current = parts;
    around.current = form;
  });

  const { id, name } = parts;
  useEffect(() => {
    const press = (): void => latest.current.press();
    const undo = [id === undefined ? null : addControl(id, press), label?.add(press)];
    return () => undo.forEach((stop) => stop?.());
  }, [id, label]);
  useEffect(
    () =>
      form?.add({
        name,
        disabled,
        entries: () => latest.current.entries(),
        reset: () => latest.current.reset(),
        problem: () => latest.current.problem(),
        focus: () => (latest.current.focus ? latest.current.focus() : node.current?.focus()),
        node: () => node.current,
      }),
    [form, name, disabled],
  );

  const [extend] = useState(() => (target: FieldElement): void => {
    // React Native's own TextInput adds its methods to the view in the same way
    Object.defineProperties(target, {
      value: { configurable: true, get: () => latest.current.read(), set: (value: unknown) => latest.current.write(String(value ?? '')) },
      valueAsNumber: { configurable: true, get: () => (latest.current.read() === '' ? NaN : Number(latest.current.read())) },
      name: { configurable: true, get: () => latest.current.name ?? '' },
      type: { configurable: true, get: () => latest.current.type },
      disabled: { configurable: true, get: () => !!latest.current.disabled },
      form: { configurable: true, get: () => around.current?.element ?? null },
      validationMessage: { configurable: true, get: () => latest.current.problem() ?? '' },
      checkValidity: { configurable: true, value: () => latest.current.problem() === null },
      reportValidity: {
        configurable: true,
        value: () => {
          const problem = latest.current.problem();
          if (problem !== null) AccessibilityInfo.announceForAccessibility(problem);
          return problem === null;
        },
      },
      click: { configurable: true, value: () => latest.current.press() },
      showPicker: { configurable: true, value: () => latest.current.press() },
      ...latest.current.element,
    });
  });

  const take = useCallback(
    (target: FieldElement | null) => {
      if (!target) return undefined;
      node.current = target;
      extend(target);
      return attach(ref, target);
    },
    [ref, extend],
  );

  return {
    ref: take,
    element: () => node.current as FieldElement,
    disabled,
    label: label?.text || named || undefined,
    submit: () => form?.submit(),
  };
}

/** Whether a node is a field of a kind, as `node instanceof HTMLInputElement` asks in a browser. */
export function isField(node: unknown, kind: 'input' | 'textarea' | 'select'): node is FieldElement {
  if (typeof node !== 'object' || node === null || !('type' in node) || typeof node.type !== 'string') return false;
  return kind === (node.type === 'textarea' ? 'textarea' : node.type.startsWith('select-') ? 'select' : 'input');
}

/** What `required`, `minLength`, `pattern` and the like say about a value, as a browser checks them before it sends a form. */
export interface Rules {
  type?: string;
  required?: boolean;
  minLength?: number;
  pattern?: string;
  min?: number | string;
  max?: number | string;
}

const EMAIL = /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d](?:[a-z\d-]*[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)*$/i;

export function problemWith(value: string, rules: Rules): string | null {
  if (value === '') return rules.required ? 'Please fill out this field.' : null;
  if (rules.type === 'email' && !EMAIL.test(value)) return 'Please enter an email address.';
  if (rules.type === 'url' && !/^[a-z][a-z\d+.-]*:./i.test(value)) return 'Please enter a URL.';
  if (rules.minLength !== undefined && value.length < rules.minLength) return `Please lengthen this text to ${rules.minLength} characters or more.`;
  if (rules.pattern !== undefined && !new RegExp(`^(?:${rules.pattern})$`, 'u').test(value)) return 'Please match the requested format.';
  if (rules.type === 'number' || rules.type === 'range') {
    if (Number.isNaN(Number(value))) return 'Please enter a number.';
    if (rules.min !== undefined && Number(value) < Number(rules.min)) return `Value must be greater than or equal to ${rules.min}.`;
    if (rules.max !== undefined && Number(value) > Number(rules.max)) return `Value must be less than or equal to ${rules.max}.`;
  }
  return null;
}
