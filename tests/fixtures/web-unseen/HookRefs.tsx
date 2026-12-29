import { useCallback, useRef, useState } from 'react';
function useMeasure<T extends HTMLElement>() {
  const [tag, setTag] = useState('');
  const [node, setNode] = useState<T | null>(null);
  const ref = useCallback((el: T | null) => { setNode(el); if (el) setTag((t) => t + el.tagName); }, []);
  return { ref, tag, node };
}
function useBox() {
  const [seen, setSeen] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => { if (el) setSeen((n) => n + 1); }, []);
  return [ref, seen] as const;
}
export function HookRefs() {
  const { ref, tag, node } = useMeasure<HTMLParagraphElement>();
  const [box, seen] = useBox();
  const m = useMeasure<HTMLElement>();
  const [n, setN] = useState(0);
  const own = useRef<HTMLElement | null>(null);
  return (
    <section>
      <p ref={ref}>one {tag} {node?.tagName}</p>
      <b ref={box}>two {seen}</b>
      <i ref={(el) => { own.current = el; }}>three {m.tag}</i>
      <u ref={m.ref}>x</u>
      <button onClick={() => setN(n + 1)}>more {n} {own.current?.tagName}</button>
    </section>
  );
}
