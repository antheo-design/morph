import { cloneElement, type ReactElement } from 'react';

/** Whether a component only stands around an element and adds nothing to the screen (element-known.tsx): props are for what is in it. */
export const isAround = (type: unknown): boolean => typeof type === 'function' && (type as { isAround?: boolean }).isAround === true;

/** The element itself, inside what only stands around it. */
export const within = (element: ReactElement): ReactElement => (isAround(element.type) ? within((element.props as { children: ReactElement }).children) : element);

/** The same with props for the element itself. */
export const onInner = (element: ReactElement, props: object): ReactElement => (isAround(element.type) ? cloneElement(element, undefined, onInner((element.props as { children: ReactElement }).children, props)) : cloneElement(element, props));
