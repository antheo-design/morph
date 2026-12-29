import { createContext, use, type ReactNode } from 'react';
import { useLabelled } from './lib-control';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Switch, drawn as it is written so that it looks as it does on the web. */

const Around = createContext({ checked: false, disabled: false });

export interface RootProps extends PartProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  required?: boolean;
  name?: string;
  value?: string;
}

export function Root({ checked, defaultChecked = false, onCheckedChange, required: _required, name: _name, value: _value, children, disabled = false, id, ...props }: RootProps): ReactNode {
  const [current, set] = useControlled(checked, defaultChecked, onCheckedChange);
  const toggle = (): void => set(!current);
  const label = useLabelled(id, () => !disabled && toggle());
  return (
    <Around value={{ checked: current, disabled }}>
      <Part role="switch" aria-label={label} {...props} id={id} disabled={disabled} aria-checked={current} state={{ checked: current }} act={toggle}>{children}</Part>
    </Around>
  );
}

export function Thumb(props: PartProps): ReactNode {
  const state = use(Around);
  return <Part {...props} state={state} />;
}

// the names Radix also gives them
export { Root as Switch, Thumb as SwitchThumb };
