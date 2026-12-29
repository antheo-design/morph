import type { GestureResponderEvent, HostInstance } from 'react-native';

/** The field that has the focus, when it has something to do once it loses it. */
let waiting: (HostInstance & { blur(): void }) | null = null;

/** Called by a field as it gets the focus and as it loses it. */
export function waitToLeave(field: (HostInstance & { blur(): void }) | null): void {
  waiting = field;
}

/**
 * A browser takes the focus from a field as soon as something else is pressed: `onBlur` saves or checks what is typed
 * before the click runs. A phone leaves the focus where it is, so the box around the page tells the field, unless what is
 * pressed prevents that as it does in a browser (`onMouseDown={(e) => e.preventDefault()}`).
 */
export function leaveField(event: GestureResponderEvent): void {
  if (!waiting || event.target === waiting || event.isDefaultPrevented()) return;
  waiting.blur();
}
