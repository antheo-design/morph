import { CONTROLLED_FILE, DEFAULT_VALUE_FILE, PUT_BACK_SOURCE, type FieldFile } from '../shared/field-helpers.js';

/** The directives the files export; `<script setup>` registers an import that starts with `v`. */
export const VUE_CONTROLLED = 'vControlled';
export const VUE_DEFAULT_VALUE = 'vDefaultValue';
export const VUE_DEFAULT_CHECKED = 'vDefaultChecked';

/** `v-controlled`: the field's own `value` or `checked` is put back once the event's handlers have run and Vue has drawn. */
const CONTROLLED_SOURCE = `import { nextTick, type ObjectDirective, type VNode } from 'vue';

${PUT_BACK_SOURCE}
/** Each field on the page with what the component last drew it with. */
const drawn = new Map<Field, VNode>();
/** The value a component gave a field, while Vue draws it with another one. */
const given = new WeakMap<VNode, unknown>();

const putBack = (field: Field): void => show(field, (drawn.get(field)?.props ?? {}) as Held);

/** Choosing one radio takes the choice from the others of its group, so all of them are looked at. */
function groupOf(field: Field): Field[] {
  if (!isTick(field) || field.type !== 'radio' || !field.name) return [field];
  return [...drawn.keys()].filter((other) => isTick(other) && other.type === 'radio' && other.name === field.name && other.form === field.form);
}

function afterEdit(event: Event): void {
  const field = event.currentTarget as Field;
  void nextTick(() => groupOf(field).forEach(putBack));
}

/**
 * React's controlled field: after every event it shows what the component holds, also when a handler did not take over
 * what was typed or ticked. Vue writes \`:value\` and \`:checked\` only when they change.
 */
export const ${VUE_CONTROLLED}: ObjectDirective<Field> = {
  beforeMount(field, _binding, vnode) {
    drawn.set(field, vnode);
    // the listeners written on the field are there already, so these come after them
    field.addEventListener('input', afterEdit);
    field.addEventListener('change', afterEdit);
  },
  beforeUpdate(field, _binding, vnode) {
    drawn.set(field, vnode);
    // Vue writes \`:value\` each time it draws: a field that is given none is emptied, and "1.0" becomes "1". React leaves
    // both alone, so where nothing has to change Vue is given what the field holds
    if (!vnode.props || !('value' in vnode.props) || isTick(field) || (field instanceof HTMLSelectElement && field.multiple)) return;
    if (!shows(field, vnode.props.value)) return;
    given.set(vnode, vnode.props.value);
    vnode.props.value = field.value;
  },
  updated(_field, _binding, vnode) {
    if (vnode.props && given.has(vnode)) vnode.props.value = given.get(vnode);
    given.delete(vnode);
  },
  unmounted(field) {
    drawn.delete(field);
  },
};
`;

/** `v-default-value` and `v-default-checked`: set once, before the field is on the page, and in what the server sends. */
const DEFAULT_VALUE_SOURCE = `import type { ObjectDirective, VNode } from 'vue';

/**
 * React's \`defaultValue\` and \`defaultChecked\`: a field starts on them and is the person's from then on, whatever else
 * changes on the page. A form that is reset goes back to them.
 */
const textOf = (value: unknown): string => (value == null ? '' : String(value));
/** A \`value\` goes before a default. */
const hasValue = (vnode: VNode): boolean => vnode.props?.value != null;

export const ${VUE_DEFAULT_VALUE}: ObjectDirective<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, unknown> = {
  beforeMount(field, { value }, vnode) {
    // (no default given: on a hidden field or a box, writing one would write what a form sends for it)
    if (value == null || hasValue(vnode)) return;
    if (field instanceof HTMLSelectElement) {
      const start = (Array.isArray(value) ? value : [value]).map(String);
      for (const option of field.options) if (start.includes(option.value)) option.selected = option.defaultSelected = true;
      return;
    }
    // (what the server sent has it already, and somebody may have typed since)
    if (field.defaultValue !== textOf(value)) field.value = textOf(value);
    field.defaultValue = textOf(value);
  },
  updated(field, { value, oldValue }, vnode) {
    if (field instanceof HTMLSelectElement || hasValue(vnode)) return;
    if (value != null) {
      if (field.defaultValue !== textOf(value)) field.defaultValue = textOf(value);
    } else if (oldValue != null) {
      if (field instanceof HTMLInputElement) field.removeAttribute('value');
      else field.defaultValue = '';
    }
  },
  getSSRProps: ({ value }) => (value == null ? {} : { value: textOf(value) }),
};

export const ${VUE_DEFAULT_CHECKED}: ObjectDirective<HTMLInputElement, unknown> = {
  beforeMount(field, { value }) {
    if (field.defaultChecked !== !!value) field.checked = !!value;
    field.defaultChecked = !!value;
  },
  updated(field, { value }) {
    field.defaultChecked = !!value;
  },
  getSSRProps: ({ value }) => (value ? { checked: true } : {}),
};
`;

export const VUE_FIELD_SOURCES: Readonly<Record<FieldFile, string>> = { [CONTROLLED_FILE]: CONTROLLED_SOURCE, [DEFAULT_VALUE_FILE]: DEFAULT_VALUE_SOURCE };
