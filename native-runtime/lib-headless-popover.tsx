import { type ReactNode } from 'react';
import { Box, Closer, filled, Hanging, Opener, type Filled, type HangingProps } from './lib-headless';
import { Root, usePopup } from './lib-popup';
import { Content } from './text-content';

/** Headless UI's Popover. */

interface PopoverBag {
  open: boolean;
  close: () => void;
}

function useBag(): PopoverBag {
  const { open, set } = usePopup();
  return { open, close: () => set(false) };
}

export function Popover({ children }: { children?: Filled<PopoverBag> }): ReactNode {
  return <Root><Around>{children}</Around></Root>;
}

function Around({ children }: { children?: Filled<PopoverBag> }): ReactNode {
  const bag = useBag();
  return <Closer value={bag.close}><Content>{filled(children, bag)}</Content></Closer>;
}

export { Box as PopoverGroup, Opener as PopoverButton };

export function PopoverPanel(props: HangingProps<PopoverBag>): ReactNode {
  return <Hanging hangs="dialog" {...props} bag={useBag()} />;
}
