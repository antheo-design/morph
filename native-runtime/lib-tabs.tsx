import { createContext, use, type ReactNode } from 'react';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Tabs. */

const Around = createContext<{ value: string; set: (value: string) => void; horizontal: boolean } | null>(null);

export interface RootProps extends PartProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  orientation?: 'horizontal' | 'vertical';
  activationMode?: 'automatic' | 'manual';
}

export function Root({ value, defaultValue = '', onValueChange, orientation = 'horizontal', activationMode: _mode, children, ...props }: RootProps): ReactNode {
  const [current, set] = useControlled(value, defaultValue, onValueChange);
  const horizontal = orientation === 'horizontal';
  return (
    <Around value={{ value: current, set, horizontal }}>
      <Part {...props} state={{ horizontal, vertical: !horizontal }}>{children}</Part>
    </Around>
  );
}

export function List({ loop: _loop, ...props }: PartProps & { loop?: boolean }): ReactNode {
  const tabs = use(Around);
  return <Part role="tablist" {...props} state={{ horizontal: tabs?.horizontal, vertical: !tabs?.horizontal }} />;
}

export function Trigger({ value, ...props }: PartProps & { value: string }): ReactNode {
  const tabs = use(Around);
  const active = tabs?.value === value;
  return <Part role="tab" {...props} aria-selected={active} state={{ active, selected: active, horizontal: tabs?.horizontal, vertical: !tabs?.horizontal }} act={() => tabs?.set(value)} />;
}

export function Content({ value, forceMount, style, ...props }: PartProps & { value: string; forceMount?: boolean }): ReactNode {
  const active = use(Around)?.value === value;
  if (!active && !forceMount) return null;
  return <Part role="tabpanel" {...props} style={style} hidden={!active} state={{ active }} />;
}

// the names Radix also gives them
export { Root as Tabs, List as TabsList, Trigger as TabsTrigger, Content as TabsContent };
