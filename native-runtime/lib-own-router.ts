import { createContext } from 'react';

/** What stands behind the question mark, and the open parts of a route. */
export type Values = Record<string, string | string[]>;

export interface Going {
  replace?: boolean;
  state?: unknown;
}

/** The history of an app that brings its routes along (`<BrowserRouter>`), instead of having a file for each screen. */
export interface OwnRouter {
  pathname: string;
  /** with its mark: `?page=2` */
  search: string;
  hash: string;
  state: unknown;
  key: string;
  go: (address: string, how?: Going) => void;
  /** so many steps back, or on */
  step: (steps: number) => void;
}

/** Null under the screens of expo-router, whose routes are the files of `app/`. */
export const OwnHistory = createContext<OwnRouter | null>(null);

/** The route an element of such an app is in: where its own address ends, from which others are counted, and its open parts. */
export const InRoute = createContext<{ base: string; params: Record<string, string | undefined> }>({ base: '/', params: {} });
