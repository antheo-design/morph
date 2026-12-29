import { createContext, use, type ReactNode } from 'react';
import { useLabelled } from './lib-control';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Checkbox. */

export type CheckedState = boolean | 'indeterminate';
const Around = createContext<{ checked: CheckedState; disabled: boolean }>({ checked: false, disabled: false });

export interface RootProps extends PartProps {
  checked?: CheckedState;
  defaultChecked?: CheckedState;
  onCheckedChange?: (checked: CheckedState) => void;
  required?: boolean;
  name?: string;
  value?: string;
}

export function Root({ checked, defaultChecked = false, onCheckedChange, required: _required, name: _name, value: _value, children, disabled = false, id, ...props }: RootProps): ReactNode {
  const [current, set] = useControlled<CheckedState>(checked, defaultChecked, onCheckedChange);
  const toggle = (): void => set(current !== true);
  const label = useLabelled(id, () => !disabled && toggle());
  const now = { checked: current === true, indeterminate: current === 'indeterminate' };
  return (
    <Around value={{ checked: current, disabled }}>
      <Part role="checkbox" aria-label={label} {...props} id={id} disabled={disabled} aria-checked={current === 'indeterminate' ? 'mixed' : current} state={now} act={toggle}>{children}</Part>
    </Around>
  );
}

export function Indicator({ forceMount, ...props }: PartProps & { forceMount?: boolean }): ReactNode {
  const { checked, disabled } = use(Around);
  return checked || forceMount ? <Part {...props} state={{ checked: checked === true, indeterminate: checked === 'indeterminate', disabled }} /> : null;
}

// the names Radix also gives them
export { Root as Checkbox, Indicator as CheckboxIndicator };
