import * as t from '@babel/types';
import { camelize, capitalize, REACT_EVENTS } from '../../form/live/attributes.js';

export { BOOLEAN_ATTRIBUTES, camelize, capitalize, componentProp, elementAttribute, hyphenate } from '../../form/live/attributes.js';

/**
 * Vue's names and React's. A form gives a component's public names in React's spelling; Vue writes events and slots in its own
 * (`update:open`, `item-actions`).
 */

/** The React prop an event of a component is: `change` is `onChange`, `update:open` is `onOpenChange`. */
export function eventProp(event: string): string {
  const known = REACT_EVENTS.get(event);
  if (known) return known;
  const update = /^update:(.+)$/.exec(event);
  if (update) return `on${pascal(update[1]!)}Change`;
  return `on${pascal(event)}`;
}

/** The event a `on…` prop listens to, as Vue spells it in a vnode: `onClick` is `click`, `onUpdate:open` is `update:open`. */
export function eventOfHandlerKey(key: string): string | null {
  const m = /^on([^a-z].*)$/.exec(key);
  return m ? m[1]!.charAt(0).toLowerCase() + m[1]!.slice(1) : null;
}

function pascal(name: string): string {
  return camelize(name)
    .split(/[^A-Za-z0-9_$]+/)
    .filter(Boolean)
    .map(capitalize)
    .join('');
}

/** The prop a slot is: `default` is `children`, `item-actions` is `itemActions`. */
export function slotProp(slot: string): string {
  if (slot === 'default') return 'children';
  const name = camelize(slot).replace(/[^A-Za-z0-9_$]+(\w)?/g, (_, c: string | undefined) => (c ?? '').toUpperCase());
  if (!/^[A-Za-z_$]/.test(name)) return `slot${name}`;
  return t.isValidIdentifier(name) ? name : `${name}Slot`;
}

