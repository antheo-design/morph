import { createContext, use, type ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix ToggleGroup: one of the items on (`single`), or any number (`multiple`). */

const Around = createContext<{ isOn: (value: string) => boolean; toggle: (value: string) => void; disabled: boolean } | null>(null);

interface Shared extends PartProps {
  orientation?: 'horizontal' | 'vertical';
  rovingFocus?: boolean;
  loop?: boolean;
}

export interface SingleProps extends Shared {
  type: 'single';
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

export interface MultipleProps extends Shared {
  type: 'multiple';
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
}

export type RootProps = SingleProps | MultipleProps;

export function Root({ type, value, defaultValue, onValueChange, orientation = 'horizontal', rovingFocus: _roving, loop: _loop, disabled = false, children, ...props }: RootProps): ReactNode {
  const [current, set] = useControlled<string | string[]>(value, defaultValue ?? (type === 'multiple' ? [] : ''), onValueChange as ((value: string | string[]) => void) | undefined);
  const list = Array.isArray(current) ? current : current ? [current] : [];
  const toggle = (item: string): void => {
    const on = list.includes(item);
    if (type === 'multiple') set(on ? list.filter((other) => other !== item) : [...list, item]);
    else set(on ? '' : item);
  };
  return (
    <Around value={{ isOn: (item) => list.includes(item), toggle, disabled }}>
      <Part role="group" {...props} state={{ horizontal: orientation === 'horizontal', vertical: orientation === 'vertical' }}>{children}</Part>
    </Around>
  );
}

export function Item({ value, disabled, ...props }: PartProps & { value: string }): ReactNode {
  const group = use(Around);
  const on = group?.isOn(value) ?? false;
  return <Part role="button" {...props} disabled={disabled || group?.disabled} aria-pressed={on} state={{ on }} act={() => group?.toggle(value)} />;
}

// the names Radix also gives them
export type { SingleProps as ToggleGroupSingleProps, MultipleProps as ToggleGroupMultipleProps };
export { Root as ToggleGroup, Item as ToggleGroupItem };
