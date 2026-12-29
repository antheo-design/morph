import { createContext, use, type ReactNode } from 'react';
import { Fold } from './lib-fold';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Accordion. */

const Around = createContext<{ isOpen: (value: string) => boolean; toggle: (value: string) => void; disabled: boolean } | null>(null);
const Item_ = createContext<{ open: boolean; value: string; disabled: boolean }>({ open: false, value: '', disabled: false });

interface Shared extends PartProps {
  collapsible?: boolean;
  orientation?: 'horizontal' | 'vertical';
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

export function Root({ type, value, defaultValue, onValueChange, collapsible = false, orientation: _orientation, disabled = false, children, ...props }: RootProps): ReactNode {
  const [current, set] = useControlled<string | string[]>(value, defaultValue ?? (type === 'multiple' ? [] : ''), onValueChange as ((value: string | string[]) => void) | undefined);
  const list = Array.isArray(current) ? current : current ? [current] : [];
  const toggle = (item: string): void => {
    const open = list.includes(item);
    if (type === 'multiple') set(open ? list.filter((other) => other !== item) : [...list, item]);
    else if (!open) set(item);
    else if (collapsible) set('');
  };
  return (
    <Around value={{ isOpen: (item) => list.includes(item), toggle, disabled }}>
      <Part {...props}>{children}</Part>
    </Around>
  );
}

export function Item({ value, disabled, ...props }: PartProps & { value: string }): ReactNode {
  const root = use(Around);
  const open = root?.isOpen(value) ?? false;
  const off = disabled || root?.disabled || false;
  return (
    <Item_ value={{ open, value, disabled: off }}>
      <Part {...props} state={{ open, disabled: off }} />
    </Item_>
  );
}

export function Header(props: PartProps): ReactNode {
  const item = use(Item_);
  return <Part {...props} state={item} />;
}

export function Trigger(props: PartProps): ReactNode {
  const root = use(Around);
  const item = use(Item_);
  return <Part role="button" {...props} disabled={props.disabled || item.disabled} aria-expanded={item.open} state={{ open: item.open }} act={() => root?.toggle(item.value)} />;
}

export function Content(props: PartProps & { forceMount?: boolean }): ReactNode {
  return <Fold {...props} open={use(Item_).open} />;
}

// the names Radix also gives them
export type { SingleProps as AccordionSingleProps, MultipleProps as AccordionMultipleProps };
export { Root as Accordion, Item as AccordionItem, Header as AccordionHeader, Trigger as AccordionTrigger, Content as AccordionContent };
