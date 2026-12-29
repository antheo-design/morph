import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
interface Menu { open: boolean; toggle: () => void; pick: (e: unknown) => void }
const MenuContext = createContext<Menu | null>(null);
export function useMenu() { const m = useContext(MenuContext); if (!m) throw new Error('no menu'); return m; }
function useCount() { const [n, set] = useState(0); const up = useCallback(() => set((v) => v + 1), []); const reset = () => set(0); return { n, up, reset }; }
function useFlag(first = false): [boolean, () => void] { const [on, set] = useState(first); return [on, () => set((v) => !v)]; }
export function MenuProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((o) => !o), []);
  return <MenuContext.Provider value={{ open, toggle, pick: () => setOpen(false) }}>{children}</MenuContext.Provider>;
}
function MenuButton() { const { open, toggle } = useMenu(); const menu = useMenu(); return <p><button onClick={toggle}>{open ? 'Close' : 'Open'}</button><button onClick={menu.toggle}>B</button><button onClick={menu.pick}>C</button></p>; }
export function Plain({ onClose, onMove }: { onClose: () => void; onMove?: () => void }) { return <p><button onClick={onClose}>x</button><button onClick={onMove}>y</button></p>; }
function Btn({ onPress, label }: { onPress: () => void; label: string }) { return <button onClick={onPress}>{label}</button>; }
export function Ev() {
  const { n, up, reset } = useCount();
  const counter = useCount();
  const [on, flip] = useFlag();
  const local = useCallback(() => up(), [up]);
  return <MenuProvider><MenuButton /><button onClick={up}>{n}</button><button onClick={counter.up}>{counter.n}</button><button onClick={flip}>{String(on)}</button><button onClick={local}>l</button><button onDoubleClick={reset}>r</button><Plain onClose={reset} /><Btn onPress={up} label="b" /></MenuProvider>;
}
