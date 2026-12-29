import { useRef, useState, useLayoutEffect } from 'react';
interface P { start?: number; max?: number; label: string; onMax?: (n: number) => void }
type Q = Omit<{ a: number; b: string }, 'a'> & Partial<Pick<{ a: number; b: string }, 'a'>>;
function Two({ a = 3, ...given }: Q) { const props = { a, ...given }; return <i>{props.a} {props.b}</i>; }
function Counter({ start = 0, max = 10, ...given }: P) {
  const props = { start, max, ...given };
  const [state, setState] = useState({ count: props.start, hits: 0 });
  const latestState = useRef(state); latestState.current = state;
  const latestProps = useRef(props); latestProps.current = props;
  const increment = () => { setState((prev) => (prev.count < latestProps.current.max ? { ...prev, count: prev.count + 1 } : { ...prev, hits: prev.hits + 1 })); };
  const before = useRef({ props, state });
  useLayoutEffect(() => {
    const prevState = before.current.state; before.current = { props, state };
    if (prevState.count !== state.count && state.count === props.max) props.onMax?.(latestState.current.count);
  }, [state.count]);
  const { count, hits } = state;
  return <div><h1>{props.label} {count}</h1>{count >= props.max && <p>most {hits}</p>}<button onClick={increment}>+</button></div>;
}
export function T() { const [m, setM] = useState(0); return <><Counter label="x" max={2} onMax={setM} /><p>{m}</p><Two b="q" /></>; }
