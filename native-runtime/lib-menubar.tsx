import { createContext, use, type ReactNode } from 'react';
import { Root as Menu_ } from './lib-menu';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix Menubar: a row of menus, of which one is open at a time. */

export { Arrow, CheckboxItem, Content, Group, Item, ItemIndicator, Label, Portal, RadioGroup, RadioItem, Separator, Sub, SubContent, SubTrigger, Trigger } from './lib-menu';

const Bar = createContext<{ value: string; set: (value: string) => void } | null>(null);

export function Root({ value, defaultValue = '', onValueChange, loop: _loop, children, ...props }: PartProps & { value?: string; defaultValue?: string; onValueChange?: (value: string) => void; loop?: boolean }): ReactNode {
  const [open, set] = useControlled(value, defaultValue, onValueChange);
  return (
    <Bar value={{ value: open, set }}>
      <Part role="menubar" {...props} base={{ flexDirection: 'row' }}>{children}</Part>
    </Bar>
  );
}

export function Menu({ children, value }: { children?: ReactNode; value?: string }): ReactNode {
  const bar = use(Bar);
  const own = value ?? undefined;
  const [open, set] = useControlled<boolean>(own === undefined || !bar ? undefined : bar.value === own, false);
  return (
    <Menu_ open={open} onOpenChange={(next) => (own === undefined ? set(next) : bar?.set(next ? own : ''))}>
      {children}
    </Menu_>
  );
}

// the names Radix also gives them
export { Root as Menubar, Menu as MenubarMenu };
export { Arrow as MenubarArrow, CheckboxItem as MenubarCheckboxItem, Content as MenubarContent, Group as MenubarGroup, Item as MenubarItem, ItemIndicator as MenubarItemIndicator, Label as MenubarLabel, Portal as MenubarPortal, RadioGroup as MenubarRadioGroup, RadioItem as MenubarRadioItem, Separator as MenubarSeparator, Sub as MenubarSub, SubContent as MenubarSubContent, SubTrigger as MenubarSubTrigger, Trigger as MenubarTrigger } from './lib-menu';
