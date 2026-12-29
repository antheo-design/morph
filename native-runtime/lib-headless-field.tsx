import { cloneElement, createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { filled, useClose, type HeadlessProps } from './lib-headless';
import { joined, Part, type PartProps } from './lib-part';
import { textOf } from './text-content';

/** Headless UI's Field: a label and a description that belong to the control beside them. */

interface Field {
  label: string | undefined;
  disabled: boolean;
  /** the words of the label, and what a press on it does */
  name: (label: string | undefined) => void;
  /** a control says what a press on its label does */
  act: { current: (() => void) | null };
}

const NONE: Field = { label: undefined, disabled: false, name: () => undefined, act: { current: null } };
const Around = createContext<Field>(NONE);
export const useField = (): Field => use(Around);

interface OffBag {
  disabled: boolean;
}

export function Field({ children, disabled, ...props }: HeadlessProps<OffBag>): ReactNode {
  const outer = useField();
  const [label, name] = useState<string>();
  const act = useRef<(() => void) | null>(null);
  const isOff = disabled ?? outer.disabled;
  const field = useMemo(() => ({ label, disabled: isOff, name, act }), [label, isOff]);
  return <Around value={field}><Part {...props} disabled={isOff}>{filled(children, { disabled: isOff })}</Part></Around>;
}

/** A label is pressed for its control; `passive` ones are not. */
export function Label({ children, passive = false, htmlFor: _for, ...props }: HeadlessProps<OffBag> & { passive?: boolean; htmlFor?: string }): ReactNode {
  const { name, act, disabled } = useField();
  const inside = filled(children, { disabled });
  const words = textOf(inside);
  useLayoutEffect(() => {
    name(words || undefined);
    return () => name(undefined);
  }, [name, words]);
  const press = useCallback(() => act.current?.(), [act]);
  return <Part {...props} disabled={disabled} act={passive || act === NONE.act ? undefined : press}>{inside}</Part>;
}

interface ControlProps {
  'aria-label'?: string;
  disabled?: boolean;
  ref?: Ref<unknown>;
}

/** A text field or a select in a Field: it is called by the label, which focuses it, and is off where the field is. */
export function FieldControl({ children }: { children: ReactElement<ControlProps> }): ReactNode {
  const { label, disabled, act } = useField();
  const control = useRef<{ focus?: () => void } | null>(null);
  const { props } = children;
  const isOff = props.disabled ?? disabled;
  useLayoutEffect(() => {
    act.current = isOff ? null : () => control.current?.focus?.();
  });
  return cloneElement(children, { 'aria-label': props['aria-label'] ?? label, disabled: isOff, ref: joined(control, props.ref) });
}

export function Description({ children, ...props }: HeadlessProps<OffBag>): ReactNode {
  const { disabled } = useField();
  return <Part {...props} disabled={disabled}>{filled(children, { disabled })}</Part>;
}

export function CloseButton(props: PartProps): ReactNode {
  const close = useClose();
  return <Part role="button" {...props} act={close} />;
}

export { useClose };
