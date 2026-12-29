import { syntheticEvent, withFields, type EventHandler, type SyntheticEvent } from './element-events';

/** What Reanimated tells of a CSS transition or animation. It does not say of which view. */
interface Told {
  propertyName?: string;
  animationName?: string;
  /** in seconds, as on the web */
  elapsedTime: number;
}

/** The two targets are both nothing, and so equal, as they are on the web for the element that moved itself. */
export interface TransitionEvent extends SyntheticEvent<null> {
  /** as CSS writes it: `background-color` */
  readonly propertyName: string;
  readonly elapsedTime: number;
  readonly pseudoElement: string;
}

export interface AnimationEvent extends SyntheticEvent<null> {
  readonly animationName: string;
  readonly elapsedTime: number;
  readonly pseudoElement: string;
}

/** A handler of `onTransitionEnd` for Reanimated's `onCSSTransitionEnd`; `type` is the name the web's event has. */
export function transitionTold(type: string, handler: EventHandler<TransitionEvent> | null | undefined): ((told: Told) => void) | undefined {
  if (!handler) return undefined;
  return (told) => {
    const propertyName = (told.propertyName ?? '').replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    handler(withFields(syntheticEvent(type, null, told), { propertyName, elapsedTime: told.elapsedTime, pseudoElement: '' }));
  };
}

/** What an element hears of itself, and then what one around it hears of that: on the web such an event rises. */
export const bothTold = (inside: ((told: Told) => void) | undefined, around: ((told: Told) => void) | undefined): ((told: Told) => void) => (told) => {
  inside?.(told);
  around?.(told);
};

/** The same for `onAnimationEnd`. Reanimated names keyframes itself, so the name CSS has for them is given. */
export function animationTold(type: string, animationName: string, handler: EventHandler<AnimationEvent> | null | undefined): ((told: Told) => void) | undefined {
  if (!handler) return undefined;
  return (told) => handler(withFields(syntheticEvent(type, null, told), { animationName, elapsedTime: told.elapsedTime, pseudoElement: '' }));
}
