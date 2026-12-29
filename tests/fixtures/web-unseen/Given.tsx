import { createContext, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

interface Theme { dark: boolean; setDark: Dispatch<SetStateAction<boolean>>; size: number; setSize: (size: number) => void }
const ThemeContext = createContext<Theme | null>(null);
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false);
  const [size, setSize] = useState(1);
  return <ThemeContext.Provider value={{ dark, setDark, size, setSize }}>{children}</ThemeContext.Provider>;
}
function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('no theme');
  return theme;
}
export function Toggle() {
  const { dark, setDark, size, setSize } = useTheme();
  return <p>{String(dark)} {size}<button onClick={() => setDark((d) => !d)}>Flip</button><button onClick={() => setSize(size + 1)}>Grow</button></p>;
}
export function Stepper({ value, setValue, label }: { value: number; setValue: Dispatch<SetStateAction<number>>; label: string }) {
  return <p>{label}: {value}<button onClick={() => setValue((n) => n + 1)}>{label} up</button><button onClick={() => setValue(0)}>{label} zero</button></p>;
}
export function Given() {
  const [a, setA] = useState(1);
  const [b, setB] = useState(5);
  return <ThemeProvider><Toggle /><Stepper label="a" value={a} setValue={setA} /><Stepper label="b" value={b} setValue={setB} /><i>{a + b}</i></ThemeProvider>;
}
