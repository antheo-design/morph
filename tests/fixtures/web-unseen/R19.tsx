import React, { startTransition, useDeferredValue, useEffect, useEffectEvent, useState, useTransition } from 'react';
export function Tabs() {
  const [tab, setTab] = useState('home');
  const [pending, start] = useTransition();
  const [saving, save] = React.useTransition();
  const [saved, setSaved] = useState(0);
  return (
    <div>
      <p>{tab} {pending ? 'wait' : 'ready'} {saving ? 'saving' : 'idle'} {saved}</p>
      <button onClick={() => start(() => setTab('posts'))}>posts</button>
      <button disabled={saving} onClick={() => save(async () => { await Promise.resolve(); setSaved((n) => n + 1); })}>save</button>
      <button onClick={() => startTransition(() => { setTab('home'); })}>home</button>
    </div>
  );
}
export function Search({ rows = ['ann', 'bob', 'anna'] }: { rows?: string[] }) {
  const [text, setText] = useState('');
  const late = useDeferredValue(text);
  const found = rows.filter((r) => r.includes(late));
  return (
    <div>
      <input aria-label="Find" value={text} onChange={(e) => setText(e.target.value)} />
      <ul style={{ opacity: late === text ? 1 : 0.5 }}>{found.map((r) => <li key={r}>{r}</li>)}</ul>
    </div>
  );
}
export function Keys({ step = 1 }: { step?: number }) {
  const [n, setN] = useState(0);
  const onTick = useEffectEvent((by: number) => setN(n + by * step));
  useEffect(() => { onTick(5); }, [step]);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
export function FormAction() {
  const [names, setNames] = useState<string[]>([]);
  async function add(data: FormData) { setNames([...names, String(data.get('name'))]); }
  return (
    <form action={add}>
      <input name="name" aria-label="Name" />
      <button>Add</button>
      <p>{names.join()}</p>
    </form>
  );
}
