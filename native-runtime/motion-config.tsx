import { createContext, use, useMemo, type ReactNode } from 'react';
import { useReducedMotion } from 'react-native-reanimated';
import type { MotionNode } from './motion-node';
import { inheriting } from './motion-transition';
import type { Transition } from './motion-types';

export interface MotionSettings {
  /** how things move in it when they do not say so themselves */
  transition?: Transition | undefined;
  /** `user` listens to the setting of the phone, `always` and `never` do not. Motion's default is `never`. */
  reducedMotion?: 'user' | 'always' | 'never' | undefined;
}

export const MotionSettingsContext = createContext<MotionSettings>({});

/** The motion element around, whose variants reach the ones inside. It is a new object when its labels are others. */
export const MotionParent = createContext<{ node: MotionNode; presence: string | undefined } | null>(null);

/** Whether something is leaving, for the elements in it: an AnimatePresence says so. */
export interface PresenceState {
  id: string;
  isPresent: boolean;
  /** false: what is there from the start does not move in */
  initial: boolean;
  custom: unknown;
  /** what leaves gives up its place at once */
  pops: boolean;
  register: (id: string) => () => void;
  onExitComplete: (id: string) => void;
}
export const PresenceContext = createContext<PresenceState | null>(null);

export function MotionConfig({ children, transition, reducedMotion }: MotionSettings & { children?: ReactNode; nonce?: string }): ReactNode {
  const around = use(MotionSettingsContext);
  const key = JSON.stringify(transition);
  const settings = useMemo(
    (): MotionSettings => ({ transition: inheriting(transition, around.transition) ?? around.transition, reducedMotion: reducedMotion ?? around.reducedMotion }),
    // a transition written in the markup is a new object each time, and says the same
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, reducedMotion, around],
  );
  return <MotionSettingsContext value={settings}>{children}</MotionSettingsContext>;
}

/** Whether to leave out movement here: what MotionConfig says, and the phone's setting where it says `user`. */
export function useStill(): boolean {
  const { reducedMotion = 'never' } = use(MotionSettingsContext);
  const asked = useReducedMotion();
  return reducedMotion === 'always' || (reducedMotion === 'user' && asked);
}

/** On the web this loads Motion later to keep the page small. An app has all its code from the start. */
export function LazyMotion({ children }: { children?: ReactNode; features?: unknown; strict?: boolean }): ReactNode {
  return children;
}
export const domAnimation = {};
export const domMax = {};
export const domMin = {};
