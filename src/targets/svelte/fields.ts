import { CONTROLLED_FILE, DEFAULT_VALUE_FILE, PUT_BACK_SOURCE, type FieldFile } from '../shared/field-helpers.js';

/** The attachments the files export. */
export const SVELTE_CONTROLLED = 'controlled';
export const SVELTE_TOUCHED = 'touched';

/** `{@attach controlled(() => ({ value }))}`: puts back what the component holds, once the event's handlers have run. */
const CONTROLLED_SOURCE = `import { tick } from 'svelte';
import type { Attachment } from 'svelte/attachments';

${PUT_BACK_SOURCE}
/** Each field on the page with what the component holds for it. */
const held = new Map<Field, () => Held>();

/** Choosing one radio takes the choice from the others of its group, so all of them are looked at. */
function groupOf(field: Field): Field[] {
  if (!isTick(field) || field.type !== 'radio' || !field.name) return [field];
  return [...held.keys()].filter((other) => isTick(other) && other.type === 'radio' && other.name === field.name && other.form === field.form);
}

async function putBack(field: Field): Promise<void> {
  await tick();
  for (const each of groupOf(field)) show(each, held.get(each)?.() ?? {});
}

/**
 * React's controlled field: after every event it shows what the component holds, also when a handler did not take over
 * what was typed or ticked. Svelte writes \`value\` and \`checked\` only when they change.
 */
export function ${SVELTE_CONTROLLED}(props: () => Held): Attachment<Field> {
  return (field) => {
    held.set(field, props);
    // Svelte runs \`oninput\` and \`onchange\` when the event has come up to the root of the app, so the window is after them;
    // an event that a handler stopped on its way is looked at in a task of its own
    const view = field.ownerDocument.defaultView ?? window;
    const heard = (event: Event): void => {
      if (event.target !== field) return;
      const later = view.setTimeout(done);
      function done(): void {
        view.clearTimeout(later);
        view.removeEventListener(event.type, done);
        void putBack(field);
      }
      view.addEventListener(event.type, done);
    };
    field.addEventListener('input', heard);
    field.addEventListener('change', heard);
    return () => {
      held.delete(field);
      field.removeEventListener('input', heard);
      field.removeEventListener('change', heard);
    };
  };
}
`;

/** `{@attach touched}` beside Svelte's own `defaultValue`, where the value may change while the field is on the page. */
const DEFAULT_VALUE_SOURCE = `/**
 * React's \`defaultValue\` and \`defaultChecked\`: a field starts on them and is the person's from then on. A browser lets a
 * field nobody has touched follow its default; React counts a field it gave a start as touched, and so does this.
 */
export function ${SVELTE_TOUCHED}(field: HTMLInputElement | HTMLTextAreaElement): void {
  const { value } = field;
  if (field instanceof HTMLInputElement && /^(checkbox|radio)$/.test(field.type)) {
    const { checked } = field;
    field.checked = checked;
  } else if (value) field.value = value;
}
`;

export const SVELTE_FIELD_SOURCES: Readonly<Record<FieldFile, string>> = { [CONTROLLED_FILE]: CONTROLLED_SOURCE, [DEFAULT_VALUE_FILE]: DEFAULT_VALUE_SOURCE };
