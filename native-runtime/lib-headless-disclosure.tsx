import { createContext, use, type ReactNode } from 'react';
import { Closer, filled, UNTOUCHED, type ButtonBag, type Comes, type Filled, type HeadlessProps } from './lib-headless';
import { Part, resolved } from './lib-part';
import { useOwner, usePhases } from './lib-phases';
import { IDLE, useControlled } from './lib-state';
import { Content } from './text-content';

/** Headless UI's Disclosure: a button that unfolds what is under it. */

interface FoldBag {
  open: boolean;
  close: () => void;
}

const Around = createContext<{ open: boolean; set: (open: boolean) => void } | null>(null);
const Inside = createContext(false);

function useDisclosure(): { open: boolean; set: (open: boolean) => void } {
  const disclosure = use(Around);
  if (!disclosure) throw new Error('A part of a disclosure stands outside <Disclosure>');
  return disclosure;
}

export function Disclosure({ children, defaultOpen = false }: { children?: Filled<FoldBag>; defaultOpen?: boolean }): ReactNode {
  const [open, set] = useControlled<boolean>(undefined, defaultOpen);
  const close = (): void => set(false);
  return <Around value={{ open, set }}><Closer value={close}><Content>{filled(children, { open, close })}</Content></Closer></Around>;
}

/** Inside the panel it is a button that closes it. */
export function DisclosureButton({ children, ...props }: HeadlessProps<ButtonBag>): ReactNode {
  const { open, set } = useDisclosure();
  const closes = use(Inside);
  const bag = { ...UNTOUCHED, open, active: open, disabled: !!props.disabled, close: () => set(false) };
  return <Part role="button" aria-expanded={closes ? undefined : open} {...props} state={{ open }} act={() => set(!closes && !open)}>{filled(children, bag)}</Part>;
}

export function DisclosurePanel({ children, show, transition = false, appear, unmount = true, static: always, beforeEnter, afterEnter, beforeLeave, afterLeave, style, ...props }: HeadlessProps<FoldBag> & Comes & { show?: boolean }): ReactNode {
  const { open, set } = useDisclosure();
  const owner = useOwner(always || (show ?? open), appear);
  const state = usePhases(owner, transition, (now) => resolved(style, { ...IDLE, ...now }), { beforeEnter, afterEnter, beforeLeave, afterLeave });
  if (!owner.isThere && unmount) return null;
  return <Inside value><Part {...props} style={style} state={state} hidden={!owner.isThere}>{filled(children, { open, close: () => set(false) })}</Part></Inside>;
}
