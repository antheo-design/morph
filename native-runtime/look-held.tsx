import { useState, type Dispatch, type ReactElement, type SetStateAction } from 'react';

/** Holds a yes or no for one entry of a list, such as whether a finger is on it: a component has no state for each of its rows. */
export function Held({ children }: { children: (held: [boolean, Dispatch<SetStateAction<boolean>>]) => ReactElement }): ReactElement {
  return children(useState(false));
}
