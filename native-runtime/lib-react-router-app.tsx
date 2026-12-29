import { Children, Fragment, isValidElement, use, useCallback, useEffect, useMemo, useState, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { BackHandler, Linking } from 'react-native';
import { InRoute, OwnHistory, type Going, type OwnRouter } from './lib-own-router';
import { Inner, matchPath, Outlet, textOf, type Location, type To } from './lib-react-router';

/**
 * An app of react-router that brings its routes along: `<BrowserRouter>` with `<Routes>` in it. It keeps a history of its
 * own, which the back button and gesture of the phone go back in, so everything around the routes stays as it is.
 */

interface Entry {
  address: string;
  state: unknown;
  key: string;
}

export interface MemoryRouterProps {
  children?: ReactNode;
  initialEntries?: (string | Partial<Location>)[];
  initialIndex?: number;
}

const entryOf = (to: To, state: unknown, key: string): Entry => ({ address: textOf(to), state, key });

export function MemoryRouter({ children, initialEntries = ['/'], initialIndex = initialEntries.length - 1 }: MemoryRouterProps): ReactNode {
  const [{ entries, at }, set] = useState(() => ({ entries: initialEntries.map((one, i) => entryOf(one, typeof one === 'string' ? null : (one.state ?? null), i ? `first-${i}` : 'default')), at: initialIndex }));
  const go = useCallback((address: string, { replace = false, state = null }: Going = {}) => {
    if (/^[a-z][\w+.-]*:/i.test(address)) return void Linking.openURL(address);
    set((old) => {
      const kept = old.entries.slice(0, replace ? old.at : old.at + 1);
      return { entries: [...kept, entryOf(address, state, `${kept.length}-${address}`)], at: kept.length };
    });
  }, []);
  const step = useCallback((steps: number) => set((old) => ({ ...old, at: Math.max(0, Math.min(old.entries.length - 1, old.at + steps)) })), []);
  const isFirst = at === 0;
  useEffect(() => {
    if (isFirst) return undefined;
    const listening = BackHandler.addEventListener('hardwareBackPress', () => {
      step(-1);
      return true;
    });
    return () => listening.remove();
  }, [isFirst, step]);
  const entry = entries[at];
  const router = useMemo((): OwnRouter => {
    const [, pathname = '', search = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(entry?.address ?? '/') ?? [];
    return { pathname: pathname || '/', search: search === '?' ? '' : search, hash: hash === '#' ? '' : hash, state: entry?.state ?? null, key: entry?.key ?? 'default', go, step };
  }, [entry, go, step]);
  return <OwnHistory value={router}>{children}</OwnHistory>;
}

/** There is no address bar: it starts at `/`, which is what `basename` stands for on the web. */
export function BrowserRouter({ children }: { children?: ReactNode; basename?: string; window?: unknown }): ReactNode {
  return <MemoryRouter>{children}</MemoryRouter>;
}

export { BrowserRouter as HashRouter };

export interface RouteObject {
  path?: string;
  index?: boolean;
  caseSensitive?: boolean;
  id?: string;
  element?: ReactNode;
  Component?: ComponentType | null;
  children?: RouteObject[];
}

export interface RouteProps extends Omit<RouteObject, 'children'> {
  children?: ReactNode;
}

/** Says where something is shown; `<Routes>` reads it, and it draws nothing itself. */
export function Route(props: RouteProps): ReactElement | null {
  throw new Error(`The <Route> of "${routeOf(props).path ?? '/'}" stands outside of <Routes>, which shows what it is given`);
}

function routeOf({ path, index, caseSensitive, id, element, Component, children }: RouteProps): RouteObject {
  return { path, index, caseSensitive, id, element, Component, ...(children === undefined ? {} : { children: createRoutesFromElements(children) }) };
}

export function createRoutesFromElements(children: ReactNode): RouteObject[] {
  return Children.toArray(children).flatMap((child): RouteObject[] => {
    if (!isValidElement<RouteProps>(child)) return [];
    return child.type === Fragment ? createRoutesFromElements(child.props.children) : [routeOf(child.props)];
  });
}
export { createRoutesFromElements as createRoutesFromChildren };

const join = (base: string, path: string): string => (path.startsWith('/') ? path : `${base.replace(/\/*\*?$/, '')}/${path}`).replace(/\/{2,}/g, '/');

interface Branch {
  path: string;
  /** from the outermost route to the one that is shown, each with its whole path */
  routes: { route: RouteObject; path: string }[];
  weight: number[];
}

/** What is written stands before what is open, and that before everything else. */
const weightOf = (step: string): number => (step === '*' ? 0 : step.startsWith(':') ? 1 : 2);

function branchesOf(routes: readonly RouteObject[], base: string, around: Branch['routes'] = []): Branch[] {
  return routes.flatMap((route) => {
    const path = join(base, route.path ?? '');
    const own = [...around, { route, path }];
    const inner = route.children ? branchesOf(route.children, path, own) : [];
    // one without a path of its own only stands around others
    if (route.path === undefined && !route.index) return inner;
    return [...inner, { path, routes: own, weight: [...path.split('/').filter(Boolean).map(weightOf), ...(route.index ? [2] : [])] }];
  });
}

/** The heavier of two at the first step where they are not alike; the longer one when they are. */
function compare(a: Branch, b: Branch): number {
  for (let i = 0; i < Math.max(a.weight.length, b.weight.length); i++) {
    const by = (b.weight[i] ?? 0.5) - (a.weight[i] ?? 0.5);
    if (by) return by;
  }
  return 0;
}

export function useRoutes(routes: readonly RouteObject[], location?: string | Partial<Location>): ReactElement | null {
  const router = use(OwnHistory);
  if (!router) throw new Error('useRoutes() stands outside of a Router');
  const around = use(InRoute);
  const [here = '/'] = (location === undefined ? router.pathname : textOf(location)).split(/[?#]/);
  const branch = branchesOf(routes, around.base).sort(compare).find((one) => matchPath({ path: one.path, caseSensitive: one.routes.at(-1)?.route.caseSensitive }, here));
  if (!branch) return null;
  const params = { ...around.params, ...matchPath(branch.path, here)?.params };
  return branch.routes.reduceRight<ReactElement | null>((inside, { route: { element, Component }, path }) => {
    const base = matchPath({ path, end: false }, here)?.pathnameBase ?? '/';
    return (
      <InRoute value={{ base, params }}>
        <Inner value={inside}>{Component ? <Component /> : element === undefined ? <Outlet /> : element}</Inner>
      </InRoute>
    );
  }, null);
}

export function Routes({ children, location }: { children?: ReactNode; location?: string | Partial<Location> }): ReactElement | null {
  return useRoutes(createRoutesFromElements(children), location);
}
