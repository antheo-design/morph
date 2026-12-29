import { Redirect, Slot, type Href } from 'expo-router';
import { createContext, use, useEffect, useMemo, type ReactElement, type ReactNode } from 'react';
import type { PressHandler } from './element-events';
import NextLink from './lib-next-link';
import type { PartProps } from './lib-part';
import { OwnHistory } from './lib-own-router';
import { Content } from './text-content';
import { addressFrom, handedTo, isAt, queryOf, useBase, useGoing, usePathname, useSame, useValues } from './lib-routes';

/** `react-router` on expo-router: links, and the hooks that read an address or go to one. The routes are the files of `app/`. */

export interface Path {
  pathname: string;
  search: string;
  hash: string;
}
export type To = string | Partial<Path>;
export interface Location<State = any> extends Path {
  state: State;
  key: string;
}
export interface NavigateOptions {
  replace?: boolean;
  state?: any;
  relative?: 'route' | 'path';
  preventScrollReset?: boolean;
  flushSync?: boolean;
  viewTransition?: boolean;
}
export interface NavigateFunction {
  (to: To, options?: NavigateOptions): void;
  (steps: number): void;
}
export type NavLinkRenderProps = { isActive: boolean; isPending: boolean; isTransitioning: boolean };

export const textOf = (to: To): string => (typeof to === 'string' ? to : createPath(to));

export function createPath({ pathname = '', search = '', hash = '' }: Partial<Path>): string {
  const [query, place] = [search.replace(/^\?/, ''), hash.replace(/^#/, '')];
  return `${pathname}${query && `?${query}`}${place && `#${place}`}`;
}

export interface LinkProps extends Omit<PartProps, 'href'> {
  to: To;
  replace?: boolean;
  state?: unknown;
  relative?: 'route' | 'path';
  reloadDocument?: boolean;
  preventScrollReset?: boolean;
  viewTransition?: boolean;
  discover?: 'render' | 'none';
  target?: string;
  rel?: string;
}

export function Link({ to, replace, state, onClick, relative: _relative, reloadDocument: _reload, preventScrollReset: _keep, viewTransition: _moves, discover: _discover, ...props }: LinkProps): ReactNode {
  const { go } = useGoing();
  const address = addressFrom(useBase(), textOf(to));
  const press: PressHandler | undefined =
    state === undefined
      ? (onClick as PressHandler | undefined)
      : (event) => {
          (onClick as PressHandler | undefined)?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          go(address, { replace, state });
        };
  return <NextLink {...props} href={address} replace={replace} onClick={press as PartProps['onClick']} />;
}

/** What `<NavLink>` tells its class, its style and its children, for the ones written as functions. */
export function AtLink({ to, end = false, children }: { to: To; end?: boolean; children: (at: NavLinkRenderProps) => ReactElement }): ReactElement {
  const here = usePathname();
  return children({ isActive: isAt(here, addressFrom(useBase(), textOf(to)), end), isPending: false, isTransitioning: false });
}

export interface NavLinkProps extends LinkProps {
  end?: boolean;
  caseSensitive?: boolean;
}

export function NavLink({ end = false, caseSensitive: _case, ...props }: NavLinkProps): ReactNode {
  const here = usePathname();
  const isActive = isAt(here, addressFrom(useBase(), textOf(props.to)), end);
  return <Link {...props} aria-current={isActive ? 'page' : undefined} />;
}

export function useNavigate(): NavigateFunction {
  const base = useBase();
  const { go, step } = useGoing();
  return useMemo(
    () =>
      (to: To | number, { replace, state }: NavigateOptions = {}): void => {
        if (typeof to === 'number') step(to);
        else go(addressFrom(base, textOf(to)), { replace, state });
      },
    [base, go, step],
  );
}

export function useLocation(): Location {
  const own = use(OwnHistory);
  const pathname = usePathname();
  const query = queryOf(useValues().query);
  return useMemo(() => {
    if (own) return { pathname, search: own.search, hash: own.hash, state: own.state, key: own.key };
    const search = query && `?${query}`;
    return { pathname, search, hash: '', state: handedTo(pathname + search) ?? handedTo(pathname), key: pathname + search };
  }, [own, pathname, query]);
}

export function useParams<_Params = Record<string, string>>(): Readonly<Record<string, string | undefined>> {
  const { route } = useValues();
  return useSame(Object.fromEntries(Object.entries(route).map(([name, value]) => [name, Array.isArray(value) ? value.join('/') : value])));
}

export type URLSearchParamsInit = string | URLSearchParams | Record<string, string | string[]> | [string, string][];
export type SetURLSearchParams = (next: URLSearchParamsInit | ((before: URLSearchParams) => URLSearchParamsInit), options?: NavigateOptions) => void;

export function createSearchParams(from: URLSearchParamsInit = ''): URLSearchParams {
  if (typeof from === 'string' || from instanceof URLSearchParams) return new URLSearchParams(from);
  return new URLSearchParams(Array.isArray(from) ? from : Object.entries(from).flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((one) => [name, one])));
}

export function useSearchParams(initial?: URLSearchParamsInit): [URLSearchParams, SetURLSearchParams] {
  const here = usePathname();
  const { go } = useGoing();
  const query = queryOf(useValues().query);
  const first = initial === undefined ? '' : createSearchParams(initial).toString();
  return useMemo(() => {
    const read = (): URLSearchParams => {
      const all = new URLSearchParams(query);
      for (const [name, value] of new URLSearchParams(first)) if (!new URLSearchParams(query).has(name)) all.append(name, value);
      return all;
    };
    return [
      read(),
      (next, { replace, state } = {}) => {
        const text = createSearchParams(typeof next === 'function' ? next(read()) : next).toString();
        go(`${here}${text && `?${text}`}`, { replace, state });
      },
    ];
  }, [here, go, query, first]);
}

export function useHref(to: To): string {
  return addressFrom(useBase(), textOf(to));
}

export function Navigate({ to, replace = false, state }: { to: To; replace?: boolean; state?: unknown; relative?: 'route' | 'path' }): ReactNode {
  const { go } = useGoing();
  const address = addressFrom(useBase(), textOf(to));
  const isPlain = !use(OwnHistory) && replace && state === undefined;
  useEffect(() => {
    if (!isPlain) go(address, { replace, state });
    // it goes there once, however often what is around it is drawn
  }, [address, isPlain]);
  return isPlain ? <Redirect href={address as Href} /> : null;
}

const Told = createContext<unknown>(undefined);

/** What the route around stands around, in an app that brings its routes along (lib-react-router-app). */
export const Inner = createContext<ReactNode>(null);

/** Where a layout shows the screen it stands around. */
export function Outlet({ context }: { context?: unknown }): ReactNode {
  const inner = use(Inner);
  return <Told value={context}>{use(OwnHistory) ? <Content>{inner}</Content> : <Slot />}</Told>;
}

/** Nothing is read before a screen is shown, so it never waits. */
export function useNavigation(): { state: 'idle' | 'loading' | 'submitting'; location: Location | undefined; formData: FormData | undefined; formMethod: string | undefined; formAction: string | undefined } {
  return IDLE;
}
const IDLE = { state: 'idle', location: undefined, formData: undefined, formMethod: undefined, formAction: undefined } as const;

export function useOutletContext<Context = unknown>(): Context {
  return use(Told) as Context;
}

export interface PathMatch {
  params: Record<string, string | undefined>;
  pathname: string;
  pathnameBase: string;
  pattern: { path: string; end?: boolean; caseSensitive?: boolean };
}

/** `/users/:id` against an address. */
export function matchPath(pattern: string | PathMatch['pattern'], pathname: string): PathMatch | null {
  const { path, end = true, caseSensitive = false } = typeof pattern === 'string' ? { path: pattern } : pattern;
  const names: string[] = [];
  const steps = path.replace(/\/*\*?$/, '').replace(/^\/*/, '/').replace(/[\\.*+^${}|()[\]]/g, '\\$&').replace(/\/:([\w-]+)(\?)?/g, (_all, name: string, open?: string) => {
    names.push(name);
    return open ? '/?([^\\/]+)?' : '/([^\\/]+)';
  });
  const isOpen = path.endsWith('*');
  if (isOpen) names.push('*');
  const rest = isOpen ? '(?:\\/(.+)|\\/*)$' : end ? '\\/*$' : steps !== '/' ? '(?:(?=\\/|$))' : '';
  const found = new RegExp(`^${steps === '/' && isOpen ? '' : steps}${rest}`, caseSensitive ? undefined : 'i').exec(pathname);
  if (!found) return null;
  const params = Object.fromEntries(names.map((name, i) => [name, found[i + 1] === undefined ? (name === '*' ? '' : undefined) : decodeURIComponent(found[i + 1] ?? '')]));
  return { params, pathname: found[0] || '/', pathnameBase: found[0].slice(0, found[0].length - (params['*']?.length ?? 0)).replace(/(.)\/+$/, '$1') || '/', pattern: { path, end, caseSensitive } };
}

export function useMatch(pattern: string | PathMatch['pattern']): PathMatch | null {
  return useSame(matchPath(pattern, usePathname()));
}

export function generatePath(path: string, params: Record<string, string | null | undefined> = {}): string {
  return path
    .replace(/\/:([\w-]+)(\?)?/g, (_all, name: string, open?: string) => {
      const value = params[name];
      if (value == null && !open) throw new Error(`Missing ":${name}" param`);
      return value == null ? '' : `/${encodeURIComponent(value)}`;
    })
    .replace(/\/?\*$/, () => (params['*'] ? `/${params['*']}` : ''));
}
