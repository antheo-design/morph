import { createContext, useContext, useState, type ReactNode } from 'react';
type Theme = { name: string; flip: () => void };
const ThemeContext = createContext<Theme | undefined>(undefined);
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [name, setName] = useState('light');
  return <ThemeContext.Provider value={{ name, flip: () => setName((n) => (n === 'light' ? 'dark' : 'light')) }}>{children}</ThemeContext.Provider>;
}
export const useTheme = () => {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('no theme');
  return theme;
};
