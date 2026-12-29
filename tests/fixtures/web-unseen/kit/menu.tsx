import type { ReactNode } from 'react';
const MenuRoot = ({ children }: { children: ReactNode }) => <nav>{children}</nav>;
const MenuItem = ({ children }: { children: ReactNode }) => <a href="#m">{children}</a>;
export const Menu = Object.assign(MenuRoot, { Item: MenuItem, Rule: () => <hr /> });
