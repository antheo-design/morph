import { useEffect, useRef, useState } from 'react';
function usePrevious<T>(value: T): T | undefined { const ref = useRef<T | undefined>(undefined); useEffect(() => { ref.current = value; }); return ref.current; }
function useLatestChange<T extends object>(value: T): string { const last = useRef(value); const [said, say] = useState(''); useEffect(() => { const was = last.current; last.current = value; if (was !== value) say(JSON.stringify(was) + JSON.stringify(value)); }, [JSON.stringify(value)]); return said; }
interface P { id: number; name: string }
function A(props: P) {
  const before = useRef(props);
  const [note, setNote] = useState('');
  useEffect(() => { if (before.current.id !== props.id) setNote(`${before.current.id} to ${props.id}`); before.current = props; }, [props.id]);
  return <p>{props.name} {note}</p>;
}
function B({ name, ...rest }: P & { n: number }) {
  const [first] = useState(rest);
  const kept = useRef({ rest, name });
  const [log, setLog] = useState('');
  return <p onClick={() => setLog(`${kept.current.rest.id} ${kept.current.name}`)}>{first.id} {rest.id} {name} {log}</p>;
}
function C(props: P) { const said = useLatestChange(props); return <p>{props.id} {said}</p>; }
export function Kept() { const [n, setN] = useState(1); return <div><A id={n} name="a" /><B id={n} n={n} name="b" /><C id={n} name="c" /><button onClick={() => setN(n + 1)}>Next</button></div>; }
