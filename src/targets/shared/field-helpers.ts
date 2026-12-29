import type { EmittedFile } from '../../types.js';

/** The files that make a field behave as in React, at the root of the output, each written once when a component uses it. */
export const CONTROLLED_FILE = 'controlled.ts';
export const DEFAULT_VALUE_FILE = 'default-value.ts';
export type FieldFile = typeof CONTROLLED_FILE | typeof DEFAULT_VALUE_FILE;

/** What each conversion's components use (keyed by the conversion's diagnostics list, one per target run). */
const used = new WeakMap<object, Set<FieldFile>>();

export function useFieldFile(conversion: object, file: FieldFile): void {
  used.set(conversion, (used.get(conversion) ?? new Set<FieldFile>()).add(file));
}

export function fieldFiles(conversion: object, sources: Readonly<Record<FieldFile, string>>, pathOf: (name: string) => string): EmittedFile[] {
  return [...(used.get(conversion) ?? [])].sort().map((file) => ({ path: pathOf(file), contents: sources[file], kind: 'module' }));
}

/** How a field is given back what the component holds; the same words in each framework's file. `held` gives its props. */
export const PUT_BACK_SOURCE = `type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
interface Held {
  value?: unknown;
  checked?: unknown;
}

const isTick = (field: Field): field is HTMLInputElement => field instanceof HTMLInputElement && /^(checkbox|radio)$/.test(field.type);

/**
 * Whether a field shows a value as React sees it: any field does when none is given, and a number field that holds "1." or
 * "01" shows the number 1 (a text "1" is compared as text).
 */
function shows(field: Field, value: unknown): boolean {
  if (value == null || field.value === String(value)) return true;
  const isNumber = field instanceof HTMLInputElement && field.type === 'number';
  return isNumber && field.value !== '' && Number(field.value) === value;
}

/** Writes only what differs, so the caret stays where it is in a field that already shows its value. */
function show(field: Field, { value, checked }: Held): void {
  if (isTick(field)) {
    if (checked != null && field.checked !== !!checked) field.checked = !!checked;
  } else if (field instanceof HTMLSelectElement && field.multiple) {
    if (Array.isArray(value)) for (const option of field.options) option.selected = value.map(String).includes(option.value);
  } else if (!shows(field, value)) field.value = String(value);
}
`;
