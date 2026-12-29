import { useCallback, useEffect, useMemo, useState } from 'react';
function useCounter(first: number) {
  const [at, setAt] = useState(first);
  return { at, twice: at * 2, more: () => setAt((x) => x + 1) };
}
function useNamed() {
  const counter = useCounter(5);
  return counter;
}
function useDirect(n: number) {
  return useCounter(n);
}
function useMore() {
  const counter = useCounter(7);
  const label = `at ${counter.at}`;
  return { ...counter, label, big: counter.at > 8 };
}
function useMemoed() {
  const [on, setOn] = useState(false);
  const flip = useCallback(() => setOn((v) => !v), []);
  return useMemo(() => ({ on, flip }), [on, flip]);
}
function useTitle(text: string) {
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => setSeen((s) => [...s, text]), [text]);
  return seen;
}
export function Wrap() {
  const named = useNamed();
  const direct = useDirect(2);
  const more = useMore();
  const memoed = useMemoed();
  const { on } = memoed;
  const sum = named.at + direct.at + more.at;
  const seen = useTitle(`sum ${sum}`);
  const other = useTitle(more.label);
  const [runs, setRuns] = useState(0);
  useEffect(() => { setRuns((r) => r + 1); }, [memoed]);
  const parts = useMemo(() => [named.twice, direct.twice].join('/'), [named, direct]);
  return (
    <div>
      <p>{named.at} {direct.at} {more.at} {sum} {more.label} {String(more.big)} {parts}</p>
      <p>{on ? 'on' : 'off'} {memoed.on ? 'on' : 'off'} {runs}</p>
      <p>{seen.join()} {other.join()}</p>
      <button onClick={named.more}>named</button>
      <button onClick={direct.more}>direct</button>
      <button onClick={() => more.more()}>more</button>
      <button onClick={memoed.flip}>flip</button>
    </div>
  );
}
