import { Redirect, Slot, type Href } from 'expo-router';
import { useEffect, useMemo, type ReactElement, type ReactNode } from 'react';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';
import type { PressHandler } from './element-events';
import NextLink from './lib-next-link';
import type { PartProps } from './lib-part';
import { addressFrom, go, goBack, handedTo, isAt, queryOf, usePathname, useSame, useValues } from './lib-routes';

/** `@tanstack/react-router` on expo-router: links, and the hooks that read an address or go to one. The routes are the files of `app/`. */

type Search = Record<string, any>;
type Told<Value> = Value | true | ((before: any) => Value);

export interface NavigateOptions {
  to?: string;
  from?: string;
  href?: string;
  params?: Told<Record<string, unknown>>;
  search?: Told<Search>;
  hash?: string | true | ((before: string) => string);
  state?: any;
  replace?: boolean;
  resetScroll?: boolean;
  reloadDocument?: boolean;
  viewTransition?: unknown;
}

/** What stands behind the question mark, as TanStack writes it: words as they are, everything else as JSON. */
const read = (query: Record<string, string | string[]>): Search =>
  Object.fromEntries(
    Object.entries(query).map(([name, value]) => {
      if (typeof value !== 'string') return [name, value];
      try {
        return [name, JSON.parse(value) as unknown];
      } catch {
        return [name, value];
      }
    }),
  );

const written = (value: unknown): string => {
  if (typeof value !== 'string') return JSON.stringify(value);
  try {
    // a word that would be read as something else (`"12"`) is written with its marks
    JSON.parse(value);
    return JSON.stringify(value);
  } catch {
    return value;
  }
};

interface Place {
  here: string;
  route: Record<string, string>;
  search: Search;
}

function usePlace(): Place {
  const here = usePathname();
  const { route, query } = useValues();
  return useSame({ here, route: Object.fromEntries(Object.entries(route).map(([name, value]) => [name, Array.isArray(value) ? value.join('/') : value])), search: read(query) });
}

function addressOf({ here, route, search }: Place, { to, from, href, params, search: asked, hash }: NavigateOptions): string {
  if (href !== undefined) return href;
  const own = params === undefined || params === true ? route : typeof params === 'function' ? params(route) : { ...route, ...params };
  const filled = (path: string): string => path.replace(/\$(?:\{(\w+)\}|(\w+))|\{-?\$(\w+)\}/g, (_all, a?: string, b?: string, c?: string) => encodeURIComponent(String(own[a ?? b ?? c ?? ''] ?? ''))).replace(/\/\$$/, () => `/${String(own['_splat'] ?? '')}`);
  const path = to === undefined ? here : addressFrom(from === undefined ? here : filled(from), filled(to));
  const next = asked === undefined ? {} : asked === true ? search : typeof asked === 'function' ? asked(search) : asked;
  const query = queryOf(Object.fromEntries(Object.entries(next).flatMap(([name, value]) => (value === undefined ? [] : [[name, written(value)]]))));
  const place = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  return `${path}${query && `?${query}`}${place && `#${place}`}`;
}

type OwnProps = { style?: StyleProp<ViewStyle>; textStyle?: StyleProp<TextStyle>; [prop: string]: unknown };

export interface LinkProps extends Omit<PartProps, 'href' | 'children'>, Omit<NavigateOptions, 'state'> {
  children?: ReactNode | ((state: { isActive: boolean; isTransitioning: boolean }) => ReactNode);
  state?: unknown;
  disabled?: boolean;
  activeProps?: OwnProps | (() => OwnProps);
  inactiveProps?: OwnProps | (() => OwnProps);
  activeOptions?: { exact?: boolean; includeSearch?: boolean; includeHash?: boolean; explicitUndefined?: boolean };
  preload?: unknown;
  preloadDelay?: number;
  target?: string;
  rel?: string;
}

export function Link({ to, from, href, params, search, hash, replace, state, disabled, activeProps, inactiveProps, activeOptions, children, onClick, style, textStyle, preload: _preload, preloadDelay: _delay, resetScroll: _keep, reloadDocument: _reload, viewTransition: _moves, ...props }: LinkProps): ReactNode {
  const place = usePlace();
  const address = addressOf(place, { to, from, href, params, search, hash });
  const isActive = isAt(place.here, address, activeOptions?.exact ?? false);
  const more = isActive ? activeProps : inactiveProps;
  const { style: moreStyle, textStyle: moreText, ...own } = (typeof more === 'function' ? more() : more) ?? {};
  const press: PressHandler = (event) => {
    if (disabled) return event.preventDefault();
    (onClick as PressHandler | undefined)?.(event);
    if (event.defaultPrevented || state === undefined) return;
    event.preventDefault();
    go(address, { replace, state });
  };
  return (
    <NextLink
      {...props}
      {...own}
      href={address}
      replace={replace}
      aria-current={isActive ? 'page' : undefined}
      aria-disabled={disabled || undefined}
      onClick={press as PartProps['onClick']}
      style={typeof style === 'function' ? style : [style, moreStyle]}
      textStyle={typeof textStyle === 'function' ? textStyle : [textStyle, moreText]}
    >
      {typeof children === 'function' ? children({ isActive, isTransitioning: false }) : children}
    </NextLink>
  );
}

/** Tells what is in it whether a link leads to where the app is, for what a link says of itself then. */
export function AtLink({ activeOptions, children, ...to }: NavigateOptions & { activeOptions?: LinkProps['activeOptions']; children: (at: { isActive: boolean; isTransitioning: boolean }) => ReactElement }): ReactElement {
  const place = usePlace();
  return children({ isActive: isAt(place.here, addressOf(place, to), activeOptions?.exact ?? false), isTransitioning: false });
}

export function useNavigate({ from }: { from?: string } = {}): (options: NavigateOptions) => Promise<void> {
  const place = usePlace();
  return useMemo(
    () => (options) => {
      go(addressOf(place, { from, ...options }), options);
      return Promise.resolve();
    },
    [from, place],
  );
}

export interface ParsedLocation {
  pathname: string;
  search: Search;
  searchStr: string;
  hash: string;
  href: string;
  state: any;
}

function useHere(): ParsedLocation {
  const { here, search } = usePlace();
  const query = queryOf(useValues().query);
  return useMemo(() => {
    const searchStr = query && `?${query}`;
    const href = here + searchStr;
    return { pathname: here, search, searchStr, hash: '', href, state: handedTo(href) ?? {} };
  }, [here, search, query]);
}

export function useLocation<Picked = ParsedLocation>({ select }: { select?: (location: ParsedLocation) => Picked } = {}): Picked {
  const location = useHere();
  return select ? select(location) : (location as Picked);
}

export interface RouterState {
  location: ParsedLocation;
  resolvedLocation: ParsedLocation;
  status: 'idle' | 'pending';
  isLoading: boolean;
  isTransitioning: boolean;
}

export function useRouterState<Picked = RouterState>({ select }: { select?: (state: RouterState) => Picked } = {}): Picked {
  const location = useHere();
  const state: RouterState = { location, resolvedLocation: location, status: 'idle', isLoading: false, isTransitioning: false };
  return select ? select(state) : (state as Picked);
}

export function useRouter(): { navigate: (options: NavigateOptions) => Promise<void>; history: { back: () => void; forward: () => void; go: (steps: number) => void; push: (href: string, state?: unknown) => void; replace: (href: string, state?: unknown) => void }; invalidate: () => Promise<void>; buildLocation: (options: NavigateOptions) => { href: string }; state: RouterState } {
  const navigate = useNavigate();
  const place = usePlace();
  const state = useRouterState();
  return useMemo(
    () => ({
      navigate,
      history: {
        back: goBack,
        // a phone has no way forward again
        forward: () => undefined,
        go: (steps) => {
          for (let at = steps; at < 0; at++) goBack();
        },
        push: (href, own) => go(href, { state: own }),
        replace: (href, own) => go(href, { state: own, replace: true }),
      },
      // there is nothing to read again from a server
      invalidate: () => Promise.resolve(),
      buildLocation: (options) => ({ href: addressOf(place, options) }),
      state,
    }),
    [navigate, place, state.location],
  );
}

type Selected<Of, Picked> = { from?: string; strict?: boolean; shouldThrow?: boolean; select?: (value: Of) => Picked };

export function useParams<Picked = any>({ select }: Selected<any, Picked> = {}): Picked {
  const { route } = usePlace();
  return select ? select(route) : (route as Picked);
}

export function useSearch<Picked = any>({ select }: Selected<any, Picked> = {}): Picked {
  const { search } = usePlace();
  return select ? select(search) : (search as Picked);
}

/** The hooks of one route, by its name: `getRouteApi('/_app/users/')`. */
export function getRouteApi(id: string): { id: string; useParams: typeof useParams; useSearch: typeof useSearch; useNavigate: () => ReturnType<typeof useNavigate> } {
  // a layout and a group have a name, and no place in an address
  const from = id.split('/').filter((step) => !/^(?:_|\(.*\)$)/.test(step)).join('/') || '/';
  return { id, useParams, useSearch, useNavigate: () => useNavigate({ from }) };
}

export const useCanGoBack = (): boolean => usePathname() !== '/';

export function Navigate(options: NavigateOptions): ReactNode {
  const address = addressOf(usePlace(), options);
  const { replace = false, state } = options;
  const isPlain = replace && state === undefined;
  useEffect(() => {
    if (!isPlain) go(address, { replace, state });
    // it goes there once, however often what is around it is drawn
  }, [address, isPlain]);
  return isPlain ? <Redirect href={address as Href} /> : null;
}

/** Where a layout shows the screen it stands around. */
export function Outlet(): ReactNode {
  return <Slot />;
}
