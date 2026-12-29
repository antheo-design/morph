import { useState } from 'react';
const rows = [{ tags: ['a', 'x'], n: 1 }, { tags: ['b', 'y'], n: 2 }];
export function Track() {
  const [on, setOn] = useState(0);
  return <ul>{rows.map((row) => <li key={row.tags.filter((t) => t !== 'x').join('-')} onClick={() => setOn(row.n)}>{row.n === on ? 'on' : 'off'}<button onClick={() => setOn(row.n)}>{row.tags[0]}</button></li>)}</ul>;
}
