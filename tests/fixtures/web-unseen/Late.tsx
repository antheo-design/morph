import { useRef, useState, type ChangeEvent } from 'react';
export function Search() {
  const [query, setQuery] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (e: ChangeEvent<HTMLInputElement>) => { clearTimeout(timer.current); timer.current = setTimeout(() => setLog((l) => [...l, e.target.value]), 30); };
  const after = async (e: ChangeEvent<HTMLTextAreaElement>) => { await Promise.resolve(); setLog((l) => [...l, e.target.value]); };
  return <div>
    <input aria-label="Direct" onChange={(e) => { setTimeout(() => setQuery(e.target.value), 20); }} />
    <input aria-label="Named" onChange={later} />
    <textarea aria-label="After" onChange={after} />
    <select aria-label="Pick" onChange={(e) => { Promise.resolve().then(() => setQuery(e.target.value)); }}><option>a</option><option>b</option></select>
    <p>{query}</p><ul>{log.map((x, i) => <li key={i}>{x}</li>)}</ul>
  </div>;
}
