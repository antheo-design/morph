import { createContext, use, useSyncExternalStore, type Ref } from 'react';
import type { HostInstance } from 'react-native';

export type FormEntry = string | { name: string; type?: string; uri: string };

/** What a field tells the form it is in. */
export interface FormField {
  readonly name: string | undefined;
  readonly disabled: boolean;
  /** what it sends: nothing for an unchecked box, several for a select of several */
  entries(): FormEntry[];
  /** back to the value it started with */
  reset(): void;
  /** why the browser would not send the form, in the browser's words; null when the value is fine */
  problem(): string | null;
  focus(): void;
  /** its native view, which gives its place among the others */
  node(): HostInstance | null;
}

/** What a submit button says instead of its form. */
export interface ButtonsOwn {
  action?: string | ((data: FormEntries) => unknown);
  noValidate?: boolean;
}

export interface FormScope {
  add(field: FormField): () => void;
  /** checks the fields and sends the form, as a submit button or the return key does */
  submit(submitter?: { name?: string; value?: string }, own?: ButtonsOwn): void;
  reset(): void;
  readonly element: FormElement | null;
}

/** What a ref to a form gives: what a ref to a `<form>` gives that a phone can do. */
export interface FormElement extends HostInstance {
  submit(): void;
  requestSubmit(): void;
  reset(): void;
  checkValidity(): boolean;
  reportValidity(): boolean;
  /** what its fields hold, read as the web's `new FormData(form)` reads them */
  data(submitter?: { name?: string; value?: string }): FormEntries;
}

/** The form around a field, or null outside one. */
export const Form = createContext<FormScope | null>(null);
/** What `useFormStatus` of react-dom tells about the form around a component. */
export interface FormStatus {
  pending: boolean;
  data: FormEntries | null;
  method: string | null;
  action: string | ((data: FormEntries) => unknown) | null;
}

export const AT_REST: FormStatus = { pending: false, data: null, method: null, action: null };
export const Sending = createContext(AT_REST);

/** Whether the form around a component is being sent: from when its `action` starts until all it began is done. */
export const useFormStatus = (): FormStatus => use(Sending);

/** Whether a `<fieldset disabled>` is around a control. */
export const Disabled = createContext(false);
/** The label around a control: a press anywhere on the label is a press on the control, and its text names it. */
export const LabelAround = createContext<{ text: string; add(press: () => void): () => void } | null>(null);

/** The dialog around a form, which `<form method="dialog">` closes with the value of the button that sent it. */
export const DialogAround = createContext<((returnValue: string | undefined) => void) | null>(null);

/**
 * The FormData of a form's fields. React Native's own class can only be filled and sent; this one can also be read, and
 * is still one that `fetch` sends.
 */
export class FormEntries extends FormData {
  private readonly rows: [string, FormEntry][] = [];

  constructor(rows: Iterable<[string, FormEntry]> = []) {
    super();
    for (const [name, value] of rows) this.append(name, value);
  }

  override append(name: string, value: FormEntry): void {
    super.append(name, value);
    this.rows.push([name, value]);
  }

  override getAll(name: string): FormEntry[] {
    return this.rows.filter(([key]) => key === name).map(([, value]) => value);
  }

  get(name: string): FormEntry | null {
    return this.getAll(name)[0] ?? null;
  }

  has(name: string): boolean {
    return this.rows.some(([key]) => key === name);
  }

  entries(): IterableIterator<[string, FormEntry]> {
    return this.rows.values();
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.rows) yield name;
  }

  *values(): IterableIterator<FormEntry> {
    for (const [, value] of this.rows) yield value;
  }

  forEach(visit: (value: FormEntry, name: string, data: FormEntries) => void): void {
    for (const [name, value] of this.rows) visit(value, name, this);
  }

  [Symbol.iterator](): IterableIterator<[string, FormEntry]> {
    return this.entries();
  }
}

/** The controls on screen by id, which is how a label names the one it belongs to. */
const controls = new Map<string, () => void>();

export function addControl(id: string, press: () => void): () => void {
  controls.set(id, press);
  return () => {
    if (controls.get(id) === press) controls.delete(id);
  };
}

/** What a press on `<label htmlFor={id}>` does: focuses a text field, turns a checkbox. */
export function pressLabel(id: string | undefined): () => void {
  return () => {
    if (id !== undefined) controls.get(id)?.();
  };
}

/** The forms on screen by id: a button outside its form names it, `<button form="profile">`. */
const forms = new Map<string, FormScope>();

export function addForm(id: string, form: FormScope): () => void {
  forms.set(id, form);
  return () => {
    if (forms.get(id) === form) forms.delete(id);
  };
}

export const formOf = (id: string): FormScope | null => forms.get(id) ?? null;

/** What the labels on screen say that name their control by its id, and who shows it. */
const labels = new Map<string, string>();
const readers = new Set<() => void>();

const tellReaders = (): void => readers.forEach((reader) => reader());
const listen = (reader: () => void): (() => void) => {
  readers.add(reader);
  return () => void readers.delete(reader);
};

export function addLabel(id: string, text: string): () => void {
  labels.set(id, text);
  tellReaders();
  return () => {
    if (labels.get(id) !== text) return;
    labels.delete(id);
    tellReaders();
  };
}

/** The words of the `<label htmlFor={id}>` of a control, which may stand in another component. */
export function useLabelOf(id: string | undefined): string | undefined {
  const read = (): string | undefined => (id === undefined ? undefined : labels.get(id));
  return useSyncExternalStore(listen, read, read);
}

export type FieldRef = Ref<FieldElement>;

/** What a ref to a field gives, and what `event.target` is: a native view that also has the value a browser's has. */
export interface FieldElement extends HostInstance {
  value: string;
  readonly valueAsNumber: number;
  checked: boolean;
  indeterminate: boolean;
  readonly files: PickedFiles | null;
  readonly name: string;
  readonly type: string;
  readonly disabled: boolean;
  readonly form: FormElement | null;
  readonly validationMessage: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  /** for a select: the option that is chosen */
  selectedIndex: number;
  select(): void;
  setSelectionRange(start: number, end: number): void;
  click(): void;
  /** opens what a press on the field opens: its calendar, its options */
  showPicker(): void;
  checkValidity(): boolean;
  reportValidity(): boolean;
}

/** A file chosen on the phone: what a form sends is its address, so it can be given to `fetch` in a FormData. */
export interface PickedFile {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  readonly lastModified: number;
  readonly uri: string;
}

export type PickedFiles = readonly PickedFile[] & { item(index: number): PickedFile | null };
