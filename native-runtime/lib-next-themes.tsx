import { createContext, use, useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { phoneScheme, setScheme } from './browser-theme';

/** `next-themes` on the phone's Appearance. The choice is not kept from one start of the app to the next. */
let chosen: string | null = null;
const watchers = new Set<() => void>();

const watch = (told: () => void): (() => void) => {
  watchers.add(told);
  return () => void watchers.delete(told);
};

function choose(theme: string): void {
  chosen = theme;
  for (const told of watchers) told();
}

interface Provided {
  /** the theme until one is chosen */
  start: string;
  forced?: string;
  themes: string[];
  system: boolean;
}

const Around = createContext<Provided>({ start: 'system', themes: ['light', 'dark', 'system'], system: true });

/** What the phone is told: a theme that is neither light nor dark leaves it as the person has set it. */
const show = (theme: string): void => setScheme(theme === 'light' || theme === 'dark' ? theme : null);

export interface UseThemeProps {
  theme: string;
  setTheme: (theme: string | ((old: string) => string)) => void;
  resolvedTheme: string;
  systemTheme?: 'light' | 'dark';
  forcedTheme?: string;
  themes: string[];
}

export function useTheme(): UseThemeProps {
  const { start, forced, themes, system } = use(Around);
  const theme = useSyncExternalStore(watch, () => chosen) ?? start;
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const setTheme = useMemo(
    () => (next: string | ((old: string) => string)): void => {
      choose(typeof next === 'function' ? next(chosen ?? start) : next);
      show(forced ?? chosen ?? start);
    },
    [start, forced],
  );
  return { theme, setTheme, resolvedTheme: theme === 'system' ? scheme : theme, systemTheme: system ? phoneScheme() : undefined, forcedTheme: forced, themes };
}

export interface ThemeProviderProps {
  children?: ReactNode;
  attribute?: string | string[];
  defaultTheme?: string;
  /** this theme, whatever was chosen */
  forcedTheme?: string;
  enableSystem?: boolean;
  enableColorScheme?: boolean;
  disableTransitionOnChange?: boolean;
  storageKey?: string;
  themes?: string[];
  value?: Record<string, string>;
  nonce?: string;
}

const PAIR = ['light', 'dark'];

/** The attributes it sets on a page (`attribute`, `value`) have nothing to stand on: the app's colour scheme takes their place. */
export function ThemeProvider({ children, enableSystem = true, defaultTheme = enableSystem ? 'system' : 'light', forcedTheme, themes = PAIR, storageKey: _key, disableTransitionOnChange: _still, attribute: _attribute, enableColorScheme: _scheme }: ThemeProviderProps): ReactNode {
  const provided = useMemo((): Provided => ({ start: defaultTheme, forced: forcedTheme, themes: enableSystem ? [...themes, 'system'] : themes, system: enableSystem }), [defaultTheme, forcedTheme, themes, enableSystem]);
  useLayoutEffect(() => show(forcedTheme ?? chosen ?? defaultTheme), [forcedTheme, defaultTheme]);
  return <Around value={provided}>{children}</Around>;
}
