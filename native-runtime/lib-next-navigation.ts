import { router, usePathname as useExpoPathname, type Href } from 'expo-router';
import { useMemo } from 'react';
import { queryOf, useSame, useValues, type Values } from './lib-routes';

/** `next/navigation` on expo-router. `redirect` is in lib-next-redirect. */

const routes = {
  push: (href: string, _options?: { scroll?: boolean }) => router.push(href as Href),
  replace: (href: string, _options?: { scroll?: boolean }) => router.replace(href as Href),
  back: () => router.back(),
  forward: () => undefined,
  // a phone has the screen already, and nothing to read again from a server
  prefetch: (_href: string) => undefined,
  refresh: () => undefined,
};

export function useRouter(): typeof routes {
  return routes;
}

export function usePathname(): string {
  return useExpoPathname();
}

export function useParams<Params extends Values = Values>(): Params {
  return useSame(useValues().route) as Params;
}

export type ReadonlyURLSearchParams = URLSearchParams;

export function useSearchParams(): ReadonlyURLSearchParams {
  const text = queryOf(useValues().query);
  return useMemo(() => new URLSearchParams(text), [text]);
}

/** The parts of the address, as the root layout sees them: a layout further down cannot be told from it. */
export function useSelectedLayoutSegments(_slot?: string): string[] {
  return useSame(useExpoPathname().split('/').filter(Boolean).map(decodeURIComponent));
}

export function useSelectedLayoutSegment(_slot?: string): string | null {
  return useSelectedLayoutSegments()[0] ?? null;
}
