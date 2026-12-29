import { createContext, use, type ReactNode } from 'react';
import type { Comes } from './lib-headless';
import { Part, resolved, type PartProps } from './lib-part';
import { useOwner, usePhases, type Owner } from './lib-phases';
import { IDLE } from './lib-state';

/** Headless UI's Transition: a box that is shown and taken away, with the look of each step. */

/** What a TransitionChild comes and goes with. */
export const Coming = createContext<Owner | null>(null);

export interface TransitionProps extends PartProps, Comes {
  show?: boolean;
}

export function Transition({ show, appear, ...props }: TransitionProps): ReactNode {
  const around = use(Coming);
  const owner = useOwner(show ?? around?.open ?? true, appear);
  return <Coming value={owner}><Shown {...props} owner={owner} /></Coming>;
}

/** Comes and goes with the Transition or the dialog around it, which waits until it has gone. */
export function TransitionChild({ appear, ...props }: TransitionProps): ReactNode {
  const around = use(Coming);
  if (!around) throw new Error('A TransitionChild stands outside its Transition');
  return <Shown {...props} owner={appear ? { ...around, isFirst: false } : around} />;
}

function Shown({ owner, unmount = true, static: always, transition: _always, beforeEnter, afterEnter, beforeLeave, afterLeave, style, ...props }: Omit<TransitionProps, 'show' | 'appear'> & { owner: Owner }): ReactNode {
  const state = usePhases(owner, true, (now) => resolved(style, { ...IDLE, ...now }), { beforeEnter, afterEnter, beforeLeave, afterLeave });
  if (!owner.isThere && unmount && !always) return null;
  return <Part {...props} style={style} state={state} hidden={!owner.isThere && !always} />;
}
