/** Radix Tooltip: a long press shows it, as a phone's own controls do. */
import type { ReactNode } from 'react';
import { Root as Popup, type RootProps } from './lib-popup';

export { Arrow, Content, Portal, Provider, Trigger } from './lib-popup';

export function Root(props: RootProps): ReactNode {
  return <Popup {...props} by="hold" />;
}

// the names Radix also gives them
export { Root as Tooltip };
export { Arrow as TooltipArrow, Content as TooltipContent, Portal as TooltipPortal, Provider as TooltipProvider, Trigger as TooltipTrigger } from './lib-popup';
