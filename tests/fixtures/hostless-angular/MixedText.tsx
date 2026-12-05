import { useState, type ReactNode } from 'react';
export function Entry({ items, onPick }: { items: string[]; onPick?: (item: string) => void }) {
  const [picked, setPicked] = useState('');
  const [count, setCount] = useState(0);
  const choose = (item: string) => {
    setPicked(item);
    setCount((c) => c + 1);
    onPick?.(item);
  };
  const out: ReactNode[] = [];
  let n = 0;
  for (const item of items) {
    if (item.length < 2) continue;
    n += 1;
    out.push(
      <button key={item} type="button" data-n={n} className={picked === item ? 'on' : undefined} onClick={() => choose(item)}>
        {item} {count}
      </button>,
    );
  }
  return <div>{out}<span>{picked}</span></div>;
}
export function EvDemo() {
  const [last, setLast] = useState('');
  return <div><Entry items={['alpha', 'b', 'gamma', 'delta']} onPick={setLast} /><p>{last}</p></div>;
}
