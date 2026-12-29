import { createContext, useContext, useState, type ReactNode } from 'react';
const Ctx = createContext<{ value: string; set: (v: string) => void } | null>(null);
function useSeg() { const c = useContext(Ctx); if (!c) throw new Error('outside'); return c; }
function Segment({ initial, children }: { initial: string; children: ReactNode }) { const [value, set] = useState(initial); return <Ctx value={{ value, set }}><div role="tablist" className="inline-flex rounded-lg bg-gray-200 p-1 text-sm font-medium text-gray-600">{children}</div></Ctx>; }
function Option({ value, children }: { value: string; children: ReactNode }) { const { value: at, set } = useSeg(); const on = at === value; return <button role="tab" aria-selected={on} onClick={() => set(value)} className={`rounded-md px-3 py-1 ${on ? 'bg-white text-gray-950 shadow' : ''}`}>{children}</button>; }
export function SegmentCtx() { return <Segment initial="day"><Option value="day">Day</Option><Option value="week">Week <b>new</b></Option></Segment>; }
