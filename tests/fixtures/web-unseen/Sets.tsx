import { useState } from 'react';
export function Sets({ word = 'hello', bag }: { word?: string; bag?: any }) {
  const [picked, setPicked] = useState(new Set(['a', 'b']));
  const [first, second] = picked;
  const [a, b] = word;
  const [e, f] = bag ?? word;
  const pairs = new Map([['x', new Set([1, 2])], ['y', new Set([3])]]);
  return (
    <div>
      <p>{first} {second} {a} {b} {e} {f}</p>
      <ul>{[...pairs].map(([k, [one, two]]) => <li key={k}>{k} {one} {two}</li>)}</ul>
      <ol>{[...pairs.values()].map(([one, two]) => <li key={one}>{one} {two}</li>)}</ol>
      <button onClick={() => setPicked(new Set([...picked].slice(1)))}>drop</button>
    </div>
  );
}
