/**
 * The declaration files the browser's type checker is given for --extract-ui (see ts-slice.ts). A browser has no
 * node_modules, so the two things the slice asks the checker about that are not in the visitor's sources are written
 * out here, as declarations only:
 *
 * - the standard library the lifted props' types are written against: TypeScript's own lib.es5.d.ts (added by the
 *   build, scripts/build-browser.mjs) plus the few DOM and ES2015 types a prop is likely to name (LIB_EXTRAS);
 * - `next/navigation`, copied from the declarations of next 16.3.3 (client/components/navigation.d.ts,
 *   shared/lib/app-router-context.shared-runtime.d.ts, readonly-url-search-params.d.ts, server/request/params.d.ts),
 *   without their comments.
 *
 * The compiler in Node reads these from the project's own installed packages; if Next changes a hook's type, the
 * browser keeps printing 16.3.3's until this file is updated (the build warns when the installed Next differs, see
 * scripts/build-browser.mjs, NEXT_CHECKS).
 */

export const LIB_PATH = '/lib/lib.d.ts';
export const NEXT_NAVIGATION_PATH = '/project/node_modules/next/dist/client/components/navigation.d.ts';

/** Types the checker needs by name that lib.es5.d.ts does not declare (it stops at ES5, and has no DOM). */
export const LIB_EXTRAS = `
interface URLSearchParams {
  readonly size: number;
  append(name: string, value: string): void;
  delete(name: string, value?: string): void;
  get(name: string): string | null;
  getAll(name: string): string[];
  has(name: string, value?: string): boolean;
  set(name: string, value: string): void;
  sort(): void;
  toString(): string;
  forEach(callbackfn: (value: string, key: string, parent: URLSearchParams) => void, thisArg?: unknown): void;
}
declare var URLSearchParams: {
  prototype: URLSearchParams;
  new (init?: string[][] | Record<string, string> | string | URLSearchParams): URLSearchParams;
};
interface Map<K, V> {
  readonly size: number;
  clear(): void;
  delete(key: K): boolean;
  forEach(callbackfn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: unknown): void;
  get(key: K): V | undefined;
  has(key: K): boolean;
  set(key: K, value: V): this;
}
interface Set<T> {
  readonly size: number;
  add(value: T): this;
  clear(): void;
  delete(value: T): boolean;
  forEach(callbackfn: (value: T, value2: T, set: Set<T>) => void, thisArg?: unknown): void;
  has(value: T): boolean;
}
interface PromiseConstructor {
  readonly prototype: Promise<unknown>;
  new <T>(executor: (resolve: (value: T | PromiseLike<T>) => void, reject: (reason?: unknown) => void) => void): Promise<T>;
  resolve<T>(value: T | PromiseLike<T>): Promise<Awaited<T>>;
}
declare var Promise: PromiseConstructor;
`;

/** `next/navigation`, as the declarations of next 16.3.3 state it. */
export const NEXT_NAVIGATION_DTS = `
export type ParamValue = string | Array<string> | undefined;
export type Params = Record<string, ParamValue>;
export declare class ReadonlyURLSearchParams extends URLSearchParams {
  append(): void;
  delete(): void;
  set(): void;
  sort(): void;
}
export declare enum PrefetchKind {
  AUTO = 'auto',
  FULL = 'full',
}
export interface NavigateOptions {
  scroll?: boolean;
  transitionTypes?: string[];
}
export interface PrefetchOptions {
  kind: PrefetchKind;
  onInvalidate?: () => void;
}
export interface AppRouterInstance {
  back(): void;
  forward(): void;
  refresh(): void;
  push(href: string, options?: NavigateOptions): void;
  replace(href: string, options?: NavigateOptions): void;
  prefetch(href: string, options?: PrefetchOptions): void;
  experimental_gesturePush?(href: string, options?: NavigateOptions): void;
  bfcacheId: string;
}
export declare function useSearchParams(): ReadonlyURLSearchParams;
export declare function usePathname(): string;
export declare function useRouter(): AppRouterInstance;
export declare function useParams<T extends Params = Params>(): T;
`;
