import { router, useGlobalSearchParams, usePathname as useScreenPath, useSegments, type Href } from 'expo-router';
import { use, useMemo } from 'react';
import { InRoute, OwnHistory, type Going, type Values } from './lib-own-router';

export type { Values };

/** What the routers of the web share here: addresses in words, on expo-router, whose screens are the files of `app/`. */

/**
 * expo-router gives the parts of the route and the query as one. The segments of the route say which is which: `[id]` and
 * `[...path]` are parts of it, everything else was behind the question mark.
 */
function useScreenValues(): { route: Values; query: Values } {
  const all = useGlobalSearchParams() as Record<string, string | string[] | undefined>;
  const segments = useSegments() as readonly string[];
  const parts = new Set(segments.flatMap((segment) => /^\[(?:\.\.\.)?(.+)\]$/.exec(segment)?.[1] ?? []));
  const [route, query]: [Values, Values] = [{}, {}];
  for (const [name, value] of Object.entries(all)) if (value !== undefined) (parts.has(name) ? route : query)[name] = value;
  return { route, query };
}

export function usePathname(): string {
  const screen = useScreenPath();
  return use(OwnHistory)?.pathname ?? screen;
}

export function useValues(): { route: Values; query: Values } {
  const own = use(OwnHistory);
  const { params } = use(InRoute);
  const screen = useScreenValues();
  if (!own) return screen;
  const query: Values = {};
  for (const [name, value] of new URLSearchParams(own.search)) query[name] = name in query ? [query[name] ?? [], value].flat() : value;
  return { route: Object.fromEntries(Object.entries(params).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]]))), query };
}

/** Where an address without a slash is counted from. */
export function useBase(): string {
  const { base } = use(InRoute);
  const here = usePathname();
  return use(OwnHistory) ? base : here;
}

/** Goes to an address, and so many steps back. */
export function useGoing(): { go: (address: string, how?: Going) => void; step: (steps: number) => void } {
  const own = use(OwnHistory);
  return own ?? SCREENS;
}

/** `a=1&b=2` */
export const queryOf = (values: Values): string =>
  Object.entries(values)
    .flatMap(([name, value]) => (Array.isArray(value) ? value : [value]).map((one) => `${encodeURIComponent(name)}=${encodeURIComponent(one)}`))
    .join('&');

/** Something the hooks give, the same object as long as it says the same. */
export function useSame<Value>(value: Value): Value {
  const text = JSON.stringify(value);
  return useMemo(() => JSON.parse(text) as Value, [text]);
}

/** `settings` and `../users` from where the app is: `/team/settings`, `/users`. */
export function addressFrom(here: string, to: string): string {
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(to) || to.startsWith('/')) return to;
  const [path = '', ...rest] = to.split(/(?=[?#])/);
  if (!path) return here + rest.join('');
  const steps = here.split('/').filter(Boolean);
  for (const step of path.split('/')) {
    if (step === '..') steps.pop();
    else if (step && step !== '.') steps.push(step);
  }
  return `/${steps.join('/')}${rest.join('')}`;
}

/** What was handed along to an address, which an address cannot hold. */
const handed = new Map<string, unknown>();
export const handedTo = (address: string): unknown => handed.get(address) ?? null;

export function go(address: string, { replace = false, state }: Going = {}): void {
  if (state === undefined) handed.delete(address);
  else handed.set(address, state);
  router[replace ? 'replace' : 'push'](address as Href);
}

export const goBack = (): void => router.back();

const SCREENS = {
  go,
  step: (steps: number): void => {
    // a phone has no way forward again
    for (let at = steps; at < 0; at++) goBack();
  },
};

/** Whether an address is the one that is shown, or one above it. */
export function isAt(here: string, address: string, exactly: boolean): boolean {
  const [path = ''] = address.split(/[?#]/);
  const [own, shown] = [path.replace(/\/+$/, '') || '/', here.replace(/\/+$/, '') || '/'];
  return own.toLowerCase() === shown.toLowerCase() || (!exactly && own !== '/' && shown.toLowerCase().startsWith(`${own.toLowerCase()}/`));
}
