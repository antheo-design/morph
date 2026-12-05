/**
 * The DOM event Vue listens to for a React DOM handler, and whether the listener is passive, as React's root listener is.
 * React (17+) listens to `focusin` / `focusout` for onFocus / onBlur, so a handler on a container runs when anything
 * inside it gains or loses focus; Vue's `focus` / `blur` do not bubble. React listens to `wheel`, `touchstart` and
 * `touchmove` passively, so `preventDefault()` in their handlers does not stop the scroll; Vue's listener is passive only
 * when asked.
 */
export function vueDomEvent(event: string): { event: string; passive: boolean } {
  const name = event === 'focus' ? 'focusin' : event === 'blur' ? 'focusout' : event;
  return { event: name, passive: PASSIVE.has(name) };
}

/** The events React listens to passively at its root: a handler there cannot cancel the default. */
const PASSIVE = new Set(['wheel', 'touchstart', 'touchmove']);
