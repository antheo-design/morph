import { createContext, use, type ReactNode } from 'react';
import { Fold } from './lib-fold';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Collapsible. */

const Around = createContext<{ open: boolean; set: (open: boolean) => void; disabled: boolean } | null>(null);

export interface RootProps extends PartProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function Root({ open, defaultOpen = false, onOpenChange, disabled = false, children, ...props }: RootProps): ReactNode {
  const [shown, set] = useControlled(open, defaultOpen, onOpenChange);
  return (
    <Around value={{ open: shown, set, disabled }}>
      <Part {...props} state={{ open: shown, disabled }}>{children}</Part>
    </Around>
  );
}

export function Trigger(props: PartProps): ReactNode {
  const around = use(Around);
  const open = around?.open ?? false;
  return <Part role="button" {...props} disabled={props.disabled || around?.disabled} aria-expanded={open} state={{ open }} act={() => around?.set(!open)} />;
}

export function Content(props: PartProps & { forceMount?: boolean }): ReactNode {
  return <Fold {...props} open={use(Around)?.open ?? false} />;
}

// the names Radix also gives them
export { Root as Collapsible, Trigger as CollapsibleTrigger, Content as CollapsibleContent };
