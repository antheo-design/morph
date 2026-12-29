import { useCallback, useEffect, useRef, useState, forwardRef } from 'react';
const Box = forwardRef<HTMLDivElement, { title: string }>(({ title }, ref) => <div ref={ref} title={title}>b</div>);
export function RefCalls({ onLog }: { onLog?: (s: string) => void }) {
  const [count, setCount] = useState(0);
  const [other, setOther] = useState(0);
  const [on, setOn] = useState(true);
  const take = useCallback((node: HTMLElement | null) => { onLog?.(node ? `in ${node.tagName} ${count}` : 'out'); }, [count, onLog]);
  const once = useCallback((node: HTMLElement | null) => { if (node) onLog?.(`once ${node.tagName}`); else onLog?.('gone'); }, [onLog]);
  return (
    <div>
      {on && <p ref={take}>p</p>}
      {on && <i ref={once}>i</i>}
      <button onClick={() => setCount(count + 1)}>count {count}</button>
      <button onClick={() => setOther(other + 1)}>other {other}</button>
      <button onClick={() => setOn(!on)}>on</button>
    </div>
  );
}
export function RefBox() {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [n, setN] = useState(0);
  const [log, setLog] = useState('');
  const measure = useCallback((node: HTMLDivElement | null) => { if (node) setLog((s) => s + node.title); }, []);
  return <section><Box ref={setBox} title="t" /><Box ref={measure} title="u" /><i>{box?.title} {log}</i><button onClick={() => setN(n + 1)}>more {n}</button></section>;
}
export function Endless({ pages = 3 }: { pages?: number }) {
  const [rows, setRows] = useState([1, 2]);
  const [loading, setLoading] = useState(false);
  const seen = useRef<{ stop: () => void; go: () => void } | null>(null);
  const last = useCallback((node: HTMLLIElement | null) => {
    if (loading) return;
    seen.current?.stop();
    if (!node) return;
    let on = true;
    seen.current = { stop: () => { on = false; }, go: () => { if (on && rows.length < pages * 2) { setLoading(true); setRows((r) => [...r, r.length + 1, r.length + 2]); } } };
  }, [loading, rows.length, pages]);
  useEffect(() => { if (loading) setLoading(false); }, [loading]);
  return <div><ul>{rows.map((r, i) => (i === rows.length - 1 ? <li key={r} ref={last}>last {r}</li> : <li key={r}>{r}</li>))}</ul><button onClick={() => seen.current?.go()}>scroll</button></div>;
}
