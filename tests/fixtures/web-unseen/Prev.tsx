import { useEffect, useRef, useState } from 'react';
function Row({ n, tag }: { n: number; tag: string }) {
  const before = useRef({ n });
  const last = useRef(n);
  const [note, setNote] = useState('');
  useEffect(() => { if (before.current.n !== n) setNote(`from ${before.current.n} to ${n} (${last.current})`); before.current = { n }; last.current = n; }, [n]);
  return <p>{tag} {n} {note}</p>;
}
export function T() {
  const [n, setN] = useState(0);
  return <div><Row n={n} tag="row" /><button onClick={() => setN(n + 1)}>Next</button></div>;
}
