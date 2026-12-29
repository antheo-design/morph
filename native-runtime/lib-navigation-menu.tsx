import { createContext, use, useId, type ReactNode } from 'react';
import { Root as Popup, Trigger as PopupTrigger } from './lib-popup';
import { Part, type PartProps } from './lib-part';
import { useControlled } from './lib-state';

/** Radix NavigationMenu: a row of items, each with content that hangs under its trigger. */

export { Content, Trigger } from './lib-popup';

/** Which item is open: one at a time, by its value, and none as the empty text. */
const Around = createContext<{ open: string; set: (item: string) => void; horizontal: boolean } | null>(null);

export interface RootProps extends PartProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  orientation?: 'horizontal' | 'vertical';
  viewport?: boolean;
  delayDuration?: number;
  skipDelayDuration?: number;
}

export function Root({ value, defaultValue = '', onValueChange, orientation = 'horizontal', viewport: _viewport, delayDuration: _delay, skipDelayDuration: _skip, ...props }: RootProps): ReactNode {
  const [open, set] = useControlled(value, defaultValue, onValueChange);
  return (
    <Around value={{ open, set, horizontal: orientation === 'horizontal' }}>
      <Part role="navigation" {...props} />
    </Around>
  );
}

export function List(props: PartProps): ReactNode {
  return <Part {...props} base={use(Around)?.horizontal === false ? {} : { flexDirection: 'row', alignItems: 'center' }} />;
}

export function Item({ children, value, ...props }: PartProps & { value?: string }): ReactNode {
  const menu = use(Around);
  const own = useId();
  const id = value ?? own;
  return (
    <Popup open={menu ? menu.open === id : undefined} onOpenChange={(open) => menu?.set(open ? id : '')}>
      <Part {...props}>{children}</Part>
    </Popup>
  );
}

export function Link({ active, onSelect: _select, ...props }: PartProps & { active?: boolean; onSelect?: unknown }): ReactNode {
  return <Part role="link" {...props} state={{ active }} />;
}

export function Viewport(_props: PartProps & { forceMount?: boolean }): ReactNode {
  return null;
}

export function Indicator(_props: PartProps & { forceMount?: boolean }): ReactNode {
  return null;
}

export { PopupTrigger as NavigationMenuTrigger, Root as NavigationMenu, List as NavigationMenuList, Item as NavigationMenuItem, Link as NavigationMenuLink, Viewport as NavigationMenuViewport, Indicator as NavigationMenuIndicator };
export { Content as NavigationMenuContent } from './lib-popup';
