import { WRITTEN, written, type WrittenPackage } from './packages.js';

/**
 * What a page's component asks of React and of state libraries made for it, written out over what these have without
 * React: `redux`, `zustand/vanilla`, `jotai/vanilla`. A phone keeps React, so it keeps the packages themselves.
 */

/** The hooks of React 18 and 19 that are made of its others. */
const REACT = String.raw`
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

interface RunningAction {
  ended: (() => void)[];
}

let runningAction: RunningAction | null = null;

/** Runs an action to its end, then what waited for it. */
export async function runAction<Result>(action: () => Result | Promise<Result>): Promise<Result> {
  const around = runningAction;
  const own: RunningAction = { ended: [] };
  runningAction = own;
  try {
    const result = action();
    runningAction = around;
    return await result;
  } finally {
    runningAction = around;
    for (const end of own.ended) end();
  }
}

/** Runs an update that may wait, and says whether one that takes its time is under way. */
export function useTransition(): [boolean, (action: () => unknown) => void] {
  const [running, setRunning] = useState(0);
  const start = useCallback((action: () => unknown) => {
    runAction(() => {
      const given = action();
      if (!(given instanceof Promise)) return given;
      setRunning((count) => count + 1);
      return given.finally(() => setRunning((count) => count - 1));
    });
  }, []);
  return [running > 0, start];
}

export function startTransition(action: () => unknown): void {
  runAction(action);
}

/** A value with the changes that are expected of the actions under way, which are gone when these end. */
export function useOptimistic<State, Expected = State | ((state: State) => State)>(state: State, update?: (state: State, expected: Expected) => State): [State, (expected: Expected) => void] {
  const [changes, setChanges] = useState<{ id: number; expected: Expected }[]>([]);
  const count = useRef(0);
  const expect = useCallback((expected: Expected) => {
    if (!runningAction) return;
    const id = ++count.current;
    runningAction.ended.push(() => setChanges((all) => all.filter((one) => one.id !== id)));
    setChanges((all) => [...all, { id, expected }]);
  }, []);
  const shown = changes.reduce<State>((value, { expected }) => (update ? update(value, expected) : typeof expected === 'function' ? expected(value) : (expected as unknown as State)), state);
  return [shown, expect];
}

/** What is known of a form while it is sent. */
export interface FormStatus {
  pending: boolean;
  data: FormData | null;
  method: string | null;
  action: ((fields: FormData) => unknown) | null;
}

export const FORM_AT_REST: FormStatus = { pending: false, data: null, method: null, action: null };

export const FormStatusContext = createContext<FormStatus>(FORM_AT_REST);

export function useFormStatus(): FormStatus {
  return useContext(FormStatusContext);
}

interface Sending {
  /** the names of fields that keep what they hold when the form is emptied */
  kept?: string[];
  said?: (status: FormStatus) => void;
  /** the button it is sent by, whose name and value go along */
  by?: HTMLElement | null;
}

/** Hands the fields of a form to an action, and empties the form when that is done. */
export async function sendForm(form: HTMLFormElement, action: (fields: FormData) => unknown, { kept = [], said, by }: Sending = {}): Promise<void> {
  const data = new FormData(form, by);
  said?.({ pending: true, data, method: form.method, action });
  try {
    await runAction(() => action(data));
    const held = [...form.elements].filter((one): one is HTMLInputElement => 'value' in one && (kept.includes((one as HTMLInputElement).name) || kept.includes(one.id)));
    const values = held.map((one) => ({ value: one.value, checked: one.checked }));
    form.reset();
    held.forEach((one, i) => {
      if (one.type === 'checkbox' || one.type === 'radio') one.checked = values[i]!.checked;
      else one.value = values[i]!.value;
    });
  } finally {
    said?.(FORM_AT_REST);
  }
}

/** A value as it was before it last changed, until what shows it had its turn. */
export function useDeferredValue<Value>(value: Value, initialValue?: Value): Value {
  const [shown, setShown] = useState<Value>(initialValue ?? value);
  useEffect(() => {
    setShown(() => value);
  }, [value]);
  return shown;
}

/** The name of the page while the component is there. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
}

/** The same, for a title that comes and goes. */
export function DocumentTitle({ text }: { text: string }) {
  useDocumentTitle(text);
  return null;
}

/** A value as it was the last time a component was drawn, which is again when the value or what else it is drawn from changes. */
export function useBefore<Value>(value: Value, first: Value, drawnFrom: unknown[] = []): Value {
  const [last, setLast] = useState<{ value: Value; before: Value; drawnFrom: unknown[] }>({ value, before: first, drawnFrom });
  if (!Object.is(last.value, value) || drawnFrom.some((one, i) => !Object.is(one, last.drawnFrom[i]))) setLast({ value, before: last.value, drawnFrom });
  return last.before;
}

/** What an action of a form came to, a way to run it, and whether it runs; one after the other. */
export function useActionState<State, Payload = void>(action: (state: State, payload: Payload) => State | Promise<State>, initialState: State, permalink?: string): [State, (payload: Payload) => Promise<void>, boolean] {
  const [state, setState] = useState<State>(initialState);
  const [running, setRunning] = useState(0);
  const last = useRef<Promise<State>>(Promise.resolve(initialState));
  const dispatch = useCallback(async (payload: Payload) => {
    setRunning((count) => count + 1);
    const before = last.current;
    const next = before.then((known) => runAction(() => action(known, payload)));
    last.current = next.catch(() => before);
    try {
      const result = await next;
      setState(() => result);
    } finally {
      setRunning((count) => count - 1);
    }
  }, []);
  return [state, dispatch, running > 0];
}

export { useActionState as useFormState };
`;

/** react-redux 7 to 9, without \`connect\` */
const REACT_REDUX = String.raw`
import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

interface AnyStore {
  getState: () => any;
  dispatch: any;
  subscribe: (listener: () => void) => () => void;
}

export type TypedUseSelectorHook<State> = <Picked>(selector: (state: State) => Picked, equality?: unknown) => Picked;

export const ReactReduxContext = createContext<AnyStore | null>(null);

/** The store for everything inside it. */
export function Provider({ store, children }: { store: AnyStore; children?: ReactNode }) {
  return <ReactReduxContext.Provider value={store}>{children}</ReactReduxContext.Provider>;
}

export function useStore(): AnyStore {
  const store = useContext(ReactReduxContext);
  if (!store) throw new Error('There is no <Provider store={…}> around this component.');
  return store;
}

/** What a selector picks of the state, kept up with it. */
export function useSelector<State = any, Picked = unknown>(selector: (state: State) => Picked, equality?: unknown): Picked {
  const store = useStore();
  const state = useSyncExternalStore(store.subscribe, store.getState);
  return selector(state);
}

export function useDispatch<Dispatch = any>(): Dispatch {
  const store = useStore();
  return store.dispatch;
}

export function batch(callback: () => void): void {
  callback();
}

export function shallowEqual(a: any, b: any): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
}
`;

/** zustand 4 and 5 for stores that \`createStore\` made; the hooks \`create\` makes are written out by themselves (stores.ts). */
const ZUSTAND = String.raw`
import { useSyncExternalStore } from 'react';

interface ReadableStore<State> {
  getState: () => State;
  subscribe: (listener: () => void) => () => void;
}

export function useStore<State, Picked = State>(store: ReadableStore<State>, selector: (state: State) => Picked = (state) => state as unknown as Picked): Picked {
  const state = useSyncExternalStore(store.subscribe, store.getState);
  return selector(state);
}
`;

/** A selector compared by its members: what it picks is only read again here, so it can stay as it is. */
const SHALLOW = String.raw`
export function useShallow<State, Picked>(selector: (state: State) => Picked): (state: State) => Picked {
  return selector;
}
`;

/** jotai 2 and later */
const JOTAI = String.raw`
import { createContext, useCallback, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createStore, getDefaultStore, type Atom, type WritableAtom } from 'jotai/vanilla';

type Store = ReturnType<typeof createStore>;

const StoreContext = createContext<Store | null>(null);

/** Atoms with values of their own for everything inside it. */
export function Provider({ store, children }: { store?: Store; children?: ReactNode }) {
  const [own] = useState<Store>(() => store ?? createStore());
  return <StoreContext.Provider value={store ?? own}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  return store ?? getDefaultStore();
}

export function useAtomValue<Value>(atom: Atom<Value>): Value {
  const store = useStore();
  return useSyncExternalStore((listener) => store.sub(atom, listener), () => store.get(atom));
}

export function useSetAtom<Value, Args extends unknown[], Result>(atom: WritableAtom<Value, Args, Result>): (...args: Args) => Result {
  const store = useStore();
  return useCallback((...args: Args) => store.set(atom, ...args), [store, atom]);
}

export function useAtom<Value, Args extends unknown[], Result>(atom: WritableAtom<Value, Args, Result>): [Value, (...args: Args) => Result] {
  return [useAtomValue(atom), useSetAtom(atom)];
}
`;

const REACT_PARTS: WrittenPackage = { ...written(REACT, false, 'ts'), inParts: true };

/** Everything written out for a page. */
export const WRITTEN_WEB: ReadonlyMap<string, WrittenPackage> = new Map([
  ...WRITTEN,
  ['react', REACT_PARTS],
  ['react-dom', REACT_PARTS],
  ['react-redux', written(REACT_REDUX, false, 'tsx')],
  ['zustand', written(ZUSTAND, false, 'ts', 'zustand/vanilla')],
  ['zustand/react', written(ZUSTAND, false, 'ts')],
  ['zustand/shallow', written(SHALLOW, false, 'ts', 'zustand/vanilla/shallow')],
  ['zustand/react/shallow', written(SHALLOW, false, 'ts')],
  ['jotai', written(JOTAI, false, 'tsx', 'jotai/vanilla')],
  ['jotai/react', written(JOTAI, false, 'tsx')],
  ['jotai/utils', written('', false, 'ts', 'jotai/vanilla/utils')],
]);
