import { useEffect, useRef, useState } from 'react';

export function usePrevious<T>(value: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  useEffect(() => { ref.current = value; }, [value]);
  return ref.current;
}
const series = [101, 103, 99, 99, 120];

export function Ticker() {
  const [i, setI] = useState(0);
  const price = series[i % series.length]!;
  const before = usePrevious(price);
  const delta = before === undefined ? 0 : price - before;
  return <p><b>{price}</b> <i>{delta}</i> <button onClick={() => setI(i + 1)}>Tick</button></p>;
}

function useLast(value: number, first = -1) {
  const last = useRef(first);
  useEffect(() => { last.current = value; });
  return last.current;
}

export function Counter() {
  const last = useRef(0);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const other = useLast(count);
  useEffect(() => { last.current = count; }, [count]);
  return (
    <p>
      <b>{count}</b> <i>{last.current}</i> <u>{other}</u> {open && <em>{count - last.current}</em>}
      <button onClick={() => setCount(count + 1)}>More</button>
      <button onClick={() => setOpen(!open)}>Open</button>
      <button onClick={() => console.log(last.current)}>Ask</button>
    </p>
  );
}

function Price({ value }: { value: number }) {
  const before = usePrevious(value);
  return <s>{value > (before ?? value) ? 'up' : value < (before ?? value) ? 'down' : 'same'}</s>;
}

export function Prices() {
  const [value, setValue] = useState(5);
  return <p><Price value={value} /><button onClick={() => setValue(value + 1)}>Up</button><button onClick={() => setValue(value - 2)}>Down</button></p>;
}
