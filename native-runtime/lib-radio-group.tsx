import { createContext, use, type ReactNode } from 'react';
import { useLabelled } from './lib-control';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix RadioGroup. */

const Group = createContext<{ value: string; set: (value: string) => void; disabled: boolean } | null>(null);
const Chosen = createContext(false);

export interface RootProps extends PartProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  orientation?: 'horizontal' | 'vertical';
  required?: boolean;
  name?: string;
  loop?: boolean;
}

export function Root({ value, defaultValue = '', onValueChange, orientation: _orientation, required: _required, name: _name, loop: _loop, disabled = false, children, ...props }: RootProps): ReactNode {
  const [current, set] = useControlled(value, defaultValue, onValueChange);
  return (
    <Group value={{ value: current, set, disabled }}>
      <Part role="radiogroup" {...props}>{children}</Part>
    </Group>
  );
}

export function Item({ value, disabled, id, children, ...props }: PartProps & { value: string }): ReactNode {
  const group = use(Group);
  const checked = group?.value === value;
  const off = disabled || group?.disabled || false;
  const label = useLabelled(id, () => !off && group?.set(value));
  return (
    <Chosen value={checked}>
      <Part role="radio" aria-label={label} {...props} id={id} disabled={off} aria-checked={checked} state={{ checked }} act={() => group?.set(value)}>{children}</Part>
    </Chosen>
  );
}

export function Indicator({ forceMount, ...props }: PartProps & { forceMount?: boolean }): ReactNode {
  const checked = use(Chosen);
  return checked || forceMount ? <Part {...props} state={{ checked }} /> : null;
}

// the names Radix also gives them
export { Root as RadioGroup, Item as RadioGroupItem, Indicator as RadioGroupIndicator };
