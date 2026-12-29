/** Radix HoverCard: a finger has no hover, so a long press shows it. */
import type { ReactNode } from 'react';
import { Root as Popup, type RootProps } from './lib-popup';

export { Arrow, Content, Portal, Provider, Trigger } from './lib-popup';

export function Root(props: RootProps): ReactNode {
  return <Popup {...props} by="hold" />;
}

// the names Radix also gives them
export { Root as HoverCard };
export { Arrow as HoverCardArrow, Content as HoverCardContent, Portal as HoverCardPortal, Provider as HoverCardProvider, Trigger as HoverCardTrigger } from './lib-popup';
