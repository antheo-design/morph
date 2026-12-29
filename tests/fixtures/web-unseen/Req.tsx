import { useEffect, useRef, useState } from 'react';
function useLatest<T>(value: T) { const ref = useRef(value); useEffect(() => { ref.current = value; }); return ref; }
function useDraft(value: string) { const [draft, setDraft] = useState(value); return { draft, setDraft }; }
function useChangedTo(value: { id: string }) { const last = useRef(value); const [n, setN] = useState(0); useEffect(() => { if (last.current.id !== value.id) { last.current = value; setN((c) => c + 1); } }, [value]); return n; }
function One({ id, onPick }: { id: string; onPick: (id: string) => void }) { const latest = useLatest(id); return <button onClick={() => onPick(latest.current)}>pick {id}</button>; }
function Two({ name }: { name: string }) { const { draft, setDraft } = useDraft(name); return <p><button onClick={() => setDraft(draft + '!')}>add</button>{name} {draft}</p>; }
function Three({ id }: { id: string }) { const n = useChangedTo({ id }); return <i>{id} {n}</i>; }
export function Req() { const [at, setAt] = useState('a'); const [got, setGot] = useState(''); return <div><One id={at} onPick={setGot} /><Two name={at} /><Three id={at} /><b>{got}</b><button onClick={() => setAt(at + 'b')}>Next</button></div>; }
