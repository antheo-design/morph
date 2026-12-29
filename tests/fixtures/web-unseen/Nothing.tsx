import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
export function Sync({ value }: { value: number }) {
  useEffect(() => { document.body.dataset.count = String(value); return () => { delete document.body.dataset.count; }; }, [value]);
  return null;
}
export function Nothing() {
  const [n, setN] = useState(0);
  return <div>{n < 2 && <Sync value={n} />}<button onClick={() => setN(n + 1)}>Go</button></div>;
}
export function Gate({ ok, children }: { ok: boolean; children: React.ReactNode }) { return ok ? children : null; }
export const Out = ({ children }: { children: React.ReactNode }) => createPortal(children, document.body);
export function Late({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  if (!ready) return null;
  return createPortal(children, document.body);
}
function useCount() { const [n, setN] = useState(0); return { n, add: () => setN(n + 1) }; }
export function Gates() {
  const { n, add } = useCount();
  return <div><Gate ok={n > 0}><p>in {n}</p></Gate><Out><i>out {n}</i></Out><Late><u>late {n}</u></Late><button onClick={add}>Go</button></div>;
}
