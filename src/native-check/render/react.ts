/** A context of React, with the type of what it holds. */
export interface Context<T> {
  Provider: unknown;
  Consumer: unknown;
  _currentValue?: T;
}

/** The part of React the stand-ins use. It is the kit's own React, loaded inside the phone's realm. */
export interface ReactLike {
  createElement(type: unknown, props?: object | null, ...children: unknown[]): unknown;
  cloneElement(element: unknown, props?: object | null, ...children: unknown[]): unknown;
  isValidElement(value: unknown): value is { type: unknown; props: Record<string, unknown>; key: string | null };
  createContext<T>(value: T): Context<T>;
  memo(component: unknown): unknown;
  useState<T>(initial: T | (() => T)): [T, (next: T | ((before: T) => T)) => void];
  useReducer<S, A>(reducer: (state: S, action: A) => S, initial: S): [S, (action: A) => void];
  useRef<T>(initial: T): { current: T };
  useMemo<T>(make: () => T, deps: readonly unknown[]): T;
  useContext<T>(context: Context<T>): T;
  /** reads a context like useContext, and may stand behind a condition */
  use<T>(context: Context<T>): T;
  useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useInsertionEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  useSyncExternalStore<T>(subscribe: (changed: () => void) => () => void, read: () => T): T;
  useImperativeHandle(ref: unknown, make: () => unknown, deps?: readonly unknown[]): void;
  act(work: () => unknown): PromiseLike<unknown>;
  /** where the element being rendered was written, and the ones around that; null outside of React's work */
  captureOwnerStack?(): string | null;
  /** `A` knows the component being rendered, and is null when none is */
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { A: { getOwner(): object | null } | null };
  Children: { toArray(children: unknown): unknown[]; only(children: unknown): unknown; count(children: unknown): number };
  Fragment: unknown;
  Component: new (props: Props) => { props: Props; state: unknown };
}

export type Props = Record<string, unknown>;

/** What a stand-in package exports. */
export type Exports = Record<string, unknown>;
