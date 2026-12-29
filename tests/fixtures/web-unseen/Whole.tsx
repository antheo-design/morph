import { useState, useEffect } from 'react';
function useCounter(first: number) {
  const [at, setAt] = useState(first);
  return { at, twice: at * 2, more: () => setAt((x) => x + 1), size: at > 2 ? undefined : at };
}
function useBasket(): [string[], (x: string) => void, number] {
  const [all, setAll] = useState<string[]>([]);
  return [all, (x) => setAll((old) => [...old, x]), all.length];
}
export function Whole() {
  const counter = useCounter(1);
  const doubled = counter.at * 2;
  const { twice, size: width = 99 } = counter;
  const { more, ...rest } = counter;
  const [items, put, howMany] = useBasket();
  const basket = useBasket();
  const [names, , total] = basket;
  const shown = Object.keys(counter).length + ' ' + JSON.stringify(counter);
  const [log, setLog] = useState('');
  useEffect(() => {
    setLog((l) => l + counter.at);
  }, [counter.at]);
  const again = () => { more(); counter.more(); };
  return (
    <div>
      <p>{counter.at} {doubled} {twice} {width} {rest.at} {shown}</p>
      <p>{items.join()} {howMany} {names.join()} {total} {basket[0].length}</p>
      <p>{log}</p>
      <button onClick={again}>more</button>
      <button onClick={() => { put('q'); basket[1]('r'); }}>add</button>
    </div>
  );
}
