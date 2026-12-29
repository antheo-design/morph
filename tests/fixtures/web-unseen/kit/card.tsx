import type { ReactNode } from 'react';
export function Root({ children }: { children: ReactNode }) { return <section>{children}</section>; }
export function Header({ children }: { children: ReactNode }) { return <h3>{children}</h3>; }
export const Card = { Root, Header, Body: ({ children }: { children: ReactNode }) => <p>{children}</p> };
