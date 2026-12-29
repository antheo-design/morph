import { router, usePathname, useSegments, type Href } from 'expo-router';
import { useMemo } from 'react';
import { queryOf, useSame, useValues, type Values } from './lib-routes';

/** `next/router`, the router of the `pages` folder, on expo-router. */

type Query = Record<string, string | string[] | number | boolean | null | undefined>;
export type Url = string | { pathname?: string | null; query?: Query | string | null; hash?: string | null };

/** `{ pathname: '/posts/[id]', query: { id: 3, tab: 'new' } }` is `/posts/3?tab=new`. */
function addressOf(url: Url): string {
  if (typeof url === 'string') return url;
  const left: Values = {};
  let path = url.pathname ?? '';
  if (typeof url.query === 'string') return `${path}${url.query && '?'}${url.query.replace(/^\?/, '')}${url.hash ?? ''}`;
  for (const [name, value] of Object.entries(url.query ?? {})) {
    if (value === null || value === undefined) continue;
    const words = Array.isArray(value) ? value : [String(value)];
    const filled = path.replace(new RegExp(`\\[\\[?(?:\\.\\.\\.)?${name}\\]?\\]`), words.map(encodeURIComponent).join('/'));
    if (filled === path) left[name] = Array.isArray(value) ? value : String(value);
    path = filled;
  }
  const query = queryOf(left);
  return `${path}${query && `?${query}`}${url.hash ?? ''}`;
}

type Options = { shallow?: boolean; scroll?: boolean; locale?: string | false };
const going = (how: 'push' | 'replace') => (url: Url, as?: Url | null, _options?: Options): Promise<boolean> => {
  const address = addressOf(as ?? url);
  // `?tab=two` stays where it is
  if (address.startsWith('?')) router.setParams(Object.fromEntries(new URLSearchParams(address)));
  else router[how](address as Href);
  return Promise.resolve(true);
};

const steps = {
  push: going('push'),
  replace: going('replace'),
  back: (): void => router.back(),
  prefetch: (_url: string): Promise<void> => Promise.resolve(),
};

export type NextRouter = typeof steps & { pathname: string; route: string; asPath: string; query: Values; isReady: boolean; isFallback: boolean; basePath: string };

export function useRouter(): NextRouter {
  const path = usePathname();
  // the folder of the route, without the groups that are in no address: `/posts/[id]`
  const route = `/${(useSegments() as readonly string[]).filter((one) => !/^\(.*\)$/.test(one)).join('/')}`;
  const values = useValues();
  const query = useSame({ ...values.query, ...values.route });
  const search = queryOf(values.query);
  return useMemo(() => ({ ...steps, pathname: route, route, asPath: `${path}${search && `?${search}`}`, query, isReady: true, isFallback: false, basePath: '' }), [path, route, query, search]);
}

/** `Router.push()`, outside of a component. */
export default steps;
