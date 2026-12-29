import useCount from './lib/useCount';
import { useCount as useCounter, useFlag, useSwitch, Chip, ThemeProvider, useTheme, useTodos } from './lib';
export function Direct() { const { at, up } = useCount(3); return <button onClick={up}>{at}</button>; }
export function Via() { const { at, up } = useCounter(3); const [on, flip] = useFlag(); const [open, turn] = useSwitch(true); return <div><button onClick={up}>n{at}</button><button onClick={flip}>{on ? 'on' : 'off'}</button><button onClick={turn}>{open ? 'open' : 'shut'}</button><Chip>x{at}</Chip></div>; }
function Name() { const { name, flip } = useTheme(); const theme = useTheme(); return <button onClick={flip}>{name}{theme.name}</button>; }
export function Themed() { return <ThemeProvider><Name /></ThemeProvider>; }
export function Bought() { const n = useTodos((s) => s.items.length); return <button onClick={() => { useTodos.getState().add('x'); }}>{n}</button>; }
