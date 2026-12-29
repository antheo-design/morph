import { Slot } from '@radix-ui/react-slot';
import { createContext, createElement, useContext, useState, type ElementType, type ReactNode } from 'react';

/**
 * What reka-ui's parts do, for React, as far as the samples in fixtures/readers-vue use them: the names of its props and
 * events, the attributes it puts on its elements, and a switch that keeps its own value until it is given one. Vue's side of
 * the page uses reka-ui itself, so whatever differs here shows as a difference there.
 */
type Given = Record<string, unknown> & { as?: ElementType; asChild?: boolean; children?: ReactNode };

export function Primitive({ as = 'div', asChild, ...rest }: Given): ReactNode {
  const Tag: ElementType = asChild ? Slot : as;
  return createElement(Tag, rest);
}

export function Label({ as = 'label', ...rest }: Given): ReactNode {
  return createElement(Primitive, { as, ...rest });
}

export function Separator({ orientation = 'horizontal', decorative = false, ...rest }: Given & { orientation?: string; decorative?: boolean }): ReactNode {
  const vertical = orientation === 'vertical';
  return createElement(Primitive, { 'data-orientation': orientation, role: decorative ? 'none' : 'separator', 'aria-orientation': !decorative && vertical ? orientation : undefined, ...rest });
}

const Checked = createContext({ checked: false, disabled: false });

interface SwitchGiven extends Omit<Given, 'children'> {
  as?: ElementType;
  modelValue?: boolean;
  defaultValue?: boolean;
  onModelValueChange?: (value: boolean) => void;
  onClick?: (event: unknown) => void;
  disabled?: boolean;
  children?: (scope: { modelValue: boolean; checked: boolean }) => ReactNode;
}

export function SwitchRoot({ as = 'button', modelValue, defaultValue = false, onModelValueChange, onClick, disabled = false, children, ...rest }: SwitchGiven): ReactNode {
  const [kept, keep] = useState(defaultValue);
  const checked = modelValue ?? kept;
  const flip = (event: unknown): void => {
    onClick?.(event);
    if (modelValue === undefined) keep(!checked);
    onModelValueChange?.(!checked);
  };
  const own = { type: 'button', role: 'switch', value: 'on', 'aria-checked': checked, 'aria-required': false, 'data-state': checked ? 'checked' : 'unchecked', 'data-disabled': disabled ? '' : undefined, disabled };
  return createElement(Checked.Provider, { value: { checked, disabled } }, createElement(Primitive, { as, ...own, ...rest, onClick: flip }, children?.({ modelValue: checked, checked })));
}

export function SwitchThumb({ as = 'span', ...rest }: Given): ReactNode {
  const { checked, disabled } = useContext(Checked);
  return createElement(Primitive, { as, 'data-state': checked ? 'checked' : 'unchecked', 'data-disabled': disabled ? '' : undefined, ...rest });
}
