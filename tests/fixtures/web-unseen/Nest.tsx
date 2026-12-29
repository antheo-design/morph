import { createContext, useContext, useId, useRef, useState } from 'react';
const Theme = createContext({ colors: { ink: 'navy' }, name: 'plain' });
function useCounter(first: number) {
  const [at, setAt] = useState(first);
  return { at, more: () => setAt((x) => x + 1), user: at > 1 ? { name: `n${at}` } : null };
}
const useNumber = (n: number) => useCounter(n).at;
function useInk() {
  return useContext(Theme).colors.ink;
}
export function NestA({ id: given }: { id?: string }) {
  const ink = useContext(Theme).colors.ink;
  const { name } = useContext(Theme);
  const id = given ?? useId();
  const at = useCounter(3).at;
  const same = useInk();
  const n = useNumber(4) * 2;
  return <p id="x" data-ink={ink}>{name} {id ? 'id' : ''} {at} {same} {n}</p>;
}
export function NestB() {
  const counter = useCounter(1);
  const name = counter.user?.name ?? 'none';
  const first = useRef(counter.at).current;
  const [open] = useState(() => counter.at > 0);
  return <button onClick={counter.more}>{name} {first} {String(open)}</button>;
}
export function NestC() {
  const more = useCounter(1).more;
  const user = useCounter(2).user!;
  return <button onClick={more}>{user.name}</button>;
}
