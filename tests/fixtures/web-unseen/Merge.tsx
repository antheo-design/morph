import { forwardRef, useCallback, useRef, useState, type Ref } from 'react';
const Layer = forwardRef<HTMLInputElement, { label: string }>(function Layer({ label }, ref) {
  const root = useRef<HTMLInputElement | null>(null);
  const setRoot = useCallback((el: HTMLInputElement | null) => {
    root.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }, [ref]);
  return <label>{label}<input ref={setRoot} aria-label={label} /><button onClick={() => root.current?.focus()}>own {label}</button></label>;
});
function Plain({ label, ref }: { label: string; ref?: Ref<HTMLInputElement> }) {
  const inner = useRef<HTMLInputElement>(null);
  const both = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (!ref) return;
    if (typeof ref === 'function') ref(el);
    else ref.current = el;
  };
  return <p><input ref={both} aria-label={label} /><button onClick={() => { if (inner.current) inner.current.value = ''; }}>clear {label}</button></p>;
}
export function Merge() {
  const a = useRef<HTMLInputElement>(null); const b = useRef<HTMLInputElement>(null); const [said, setSaid] = useState('');
  return <div><Layer ref={a} label="A" /><Plain ref={b} label="B" /><button onClick={() => { a.current?.focus(); setSaid(b.current?.value ?? 'none'); }}>read</button><b>{said}</b></div>;
}
