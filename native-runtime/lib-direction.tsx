import { createContext, use, type ReactNode } from 'react';
import { I18nManager } from 'react-native';

/** Radix DirectionProvider and useDirection. */
const Around = createContext<'ltr' | 'rtl' | null>(null);

export function DirectionProvider({ dir, direction, children }: { dir?: 'ltr' | 'rtl'; direction?: 'ltr' | 'rtl'; children?: ReactNode }): ReactNode {
  return <Around value={direction ?? dir ?? null}>{children}</Around>;
}

export const Provider = DirectionProvider;

export function useDirection(local?: 'ltr' | 'rtl'): 'ltr' | 'rtl' {
  return local ?? use(Around) ?? (I18nManager.isRTL ? 'rtl' : 'ltr');
}
