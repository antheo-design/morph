import { type ReactNode } from 'react';
import { Box, filled, Hanging, Opener, useClose, usePressed, type Filled, type HangingProps, type HeadlessProps } from './lib-headless';
import { Part, type PartProps } from './lib-part';
import { Root, usePopup } from './lib-popup';
import { Content } from './text-content';

/** Headless UI's Menu. */

interface MenuBag {
  open: boolean;
  close: () => void;
}

export function Menu({ children }: { children?: Filled<MenuBag> }): ReactNode {
  return <Root><Around>{children}</Around></Root>;
}

function Around({ children }: { children?: Filled<MenuBag> }): ReactNode {
  const { open, set } = usePopup();
  return <Content>{filled(children, { open, close: () => set(false) })}</Content>;
}

export { Opener as MenuButton, Box as MenuSection };

export function MenuItems(props: HangingProps<{ open: boolean }>): ReactNode {
  return <Hanging hangs="menu" {...props} bag={{ open: usePopup().open }} />;
}

interface ItemBag {
  focus: boolean;
  /** the name the first version has for it */
  active: boolean;
  disabled: boolean;
  close: () => void;
}

export function MenuItem({ children, disabled, ...props }: HeadlessProps<ItemBag>): ReactNode {
  const close = useClose();
  const [pressed, touches] = usePressed();
  return <Part role="menuitem" {...props} {...touches} disabled={disabled} state={{ pressed }} act={close}>{filled(children, { focus: pressed, active: pressed, disabled: !!disabled, close })}</Part>;
}

export function MenuHeading(props: PartProps): ReactNode {
  return <Part role="heading" {...props} />;
}

export function MenuSeparator(props: PartProps): ReactNode {
  return <Part role="separator" {...props} />;
}

