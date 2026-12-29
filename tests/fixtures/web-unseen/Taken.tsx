import { useState } from 'react';
export function Taken({ word = 'hello', at = [3, 4, 5] }: { word?: string; at?: number[] }) {
  const [picked, setPicked] = useState(new Set(['a', 'b']));
  const [first, second = 'none'] = picked;
  const [letter, ...others] = word;
  const [x, , z = 9] = at;
  const [[key, count]] = new Map([[word, picked.size]]);
  return (
    <div>
      <p>{first} {second}</p>
      <p>{letter} {others.length}</p>
      <p>{x} {z} {key} {count}</p>
      <button onClick={() => setPicked(new Set([...picked].slice(1)))}>drop</button>
    </div>
  );
}
