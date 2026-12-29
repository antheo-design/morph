import { capitalize, REACT_EVENTS } from '../../form/live/attributes.js';

/** The names Svelte listens to and React has, which are not the same: `onclick`, `on:click`, `onClick`. */

/** The React name of a listener for an event: `click` is `onClick`, `value-change` is `onValueChange`. */
export function publicEvent(event: string): string {
  return REACT_EVENTS.get(event) ?? `on${capitalize(event.replace(/[-:.](\w)/g, (_, c: string) => c.toUpperCase()))}`;
}

/** What `onclickcapture` listens to: the event, and whether it is heard on the way down. */
export function eventOf(attribute: string): { event: string; capture: boolean } {
  const event = attribute.slice(2);
  // these two end in the word and are events of their own
  if (!event.endsWith('capture') || event === 'gotpointercapture' || event === 'lostpointercapture') return { event, capture: false };
  return { event: event.slice(0, -'capture'.length), capture: true };
}

/** Svelte listens to these without letting them hold up scrolling. */
export const isPassive = (event: string): boolean => event === 'touchstart' || event === 'touchmove';

const DELEGATED = new Set('beforeinput click change dblclick contextmenu focusin focusout input keydown keyup mousedown mousemove mouseout mouseover mouseup pointerdown pointermove pointerout pointerover pointerup touchend touchmove touchstart'.split(' '));

/** Whether Svelte 5 hears an event written as an attribute (`oninput`) at the root of the page, after the element's own listeners. */
export const isDelegated = (event: string): boolean => DELEGATED.has(event);
