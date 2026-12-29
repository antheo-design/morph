import { useState } from 'react';
function useRange(first: number) {
  const [range, setRange] = useState<[number, number]>([first, first + 10]);
  return { range, move: (by: number) => setRange(([a, b]) => [a + by, b + by]), info: { label: `from ${range[0]}` } };
}
export function SmallHook() {
  const { range, move, info } = useRange(3);
  const { label } = info;
  return <button onClick={() => move(range[0])}>{label} {range[1]}</button>;
}
export function SmallEntries({ all = { a: 1, b: 2 } }: { all?: Record<string, number> }) {
  return <ul>{Object.entries(all).map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>;
}
export function SmallMap({ all = new Map([['a', 1]]) }: { all?: Map<string, number> }) {
  return <ul>{[...all].map(([k, v]) => <li key={k}>{k}: {v}</li>)}</ul>;
}
export function SmallWords({ names = ['Ann Lee', 'Bo'] }: { names?: string[] }) {
  return <ul>{names.map(([first]) => <li key={first}>{first}</li>)}</ul>;
}
export function SmallPair({ pair = [1, 2] }: { pair?: [number, number] }) {
  const [a, b] = pair;
  return <p>{a} {b}</p>;
}
