import { useState, useRef, type ChangeEvent, type FocusEvent, type KeyboardEvent, type MouseEvent, type FormEvent, type DragEvent, type ClipboardEvent, type SyntheticEvent } from 'react';
export function Taken() {
  const [form, setForm] = useState({ name: '', email: '', agree: false });
  const [last, setLast] = useState('');
  const change = ({ target: { name, value } }: ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [name]: value }));
  const check = ({ currentTarget }: ChangeEvent<HTMLInputElement>) => { setForm({ ...form, agree: currentTarget.checked }); };
  return <form onSubmit={(e) => { e.preventDefault(); setLast(`${form.name} ${form.email} ${form.agree}`); }}>
    <input name="name" aria-label="Name" value={form.name} onChange={change} />
    <input name="email" aria-label="Email" value={form.email} onChange={({ target }) => setForm({ ...form, email: target.value })} />
    <input type="checkbox" aria-label="Agree" checked={form.agree} onChange={check} />
    <input aria-label="Key" onKeyDown={({ key, shiftKey }) => { if (key === 'Enter') setLast(shiftKey ? 'shift' : 'plain'); }} />
    <button>Save</button><p>{last}</p>
  </form>;
}
export function Focused() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('12');
  const box = useRef<HTMLDivElement>(null);
  const leave = (e: FocusEvent<HTMLDivElement>) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); };
  const done = (e: FocusEvent<HTMLInputElement>) => { setText(e.target.value.trim()); };
  return <div ref={box} onFocus={() => setOpen(true)} onBlur={leave}>
    <input aria-label="Amount" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} onBlur={done} />
    <textarea aria-label="Note" onFocus={(e) => { const area = e.target; area.setSelectionRange(0, area.value.length); }} />
    <button type="button">{open ? 'open' : 'closed'}</button>
  </div>;
}
export function Keys() {
  const [at, setAt] = useState(0);
  const items = ['a', 'b', 'c'];
  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => (i + 1) % items.length); }
    else if (e.key === 'ArrowUp') setAt((i) => (i - 1 + items.length) % items.length);
    else if (e.target instanceof HTMLElement && e.key === 'x') setAt(Number(e.target.dataset.at));
  };
  const click = (e: MouseEvent<HTMLLIElement>, i: number) => { e.stopPropagation(); setAt(e.detail > 1 ? 0 : i); };
  return <ul onKeyDown={keys}>{items.map((x, i) => <li key={x} tabIndex={0} data-at={i} onClick={(e) => click(e, i)} aria-selected={i === at}>{x}</li>)}</ul>;
}
export function Drops() {
  const [files, setFiles] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); setFiles(Array.from(e.dataTransfer.files, (f) => f.name)); };
  const paste = (e: ClipboardEvent<HTMLInputElement>) => { e.preventDefault(); setFiles([e.clipboardData.getData('text')]); };
  const pick = (e: ChangeEvent<HTMLInputElement>) => { const list = e.target.files; if (!list) return; setFiles([...list].map((f) => f.name)); e.target.value = ''; };
  const image = (e: SyntheticEvent<HTMLImageElement>) => { e.currentTarget.style.display = 'none'; };
  return <div onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false); }} onDrop={drop} data-over={over}>
    <input aria-label="Paste" onPaste={paste} /><input type="file" multiple aria-label="File" onChange={pick} /><img alt="" src="x.png" onError={image} />
    <button onMouseEnter={({ clientX }) => setFiles([String(clientX)])} onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); setFiles([String(e.clientX - box.left)]); }}>{files.join(',') || 'none'}</button>
  </div>;
}
export function Submits() {
  const [sent, setSent] = useState('');
  const submit = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget; const data = new FormData(form); await Promise.resolve(); setSent(String(data.get('q'))); form.reset(); };
  const old = (e: FormEvent) => { e.preventDefault(); const target = e.target as typeof e.target & { q: { value: string } }; setSent(target.q.value); };
  return <><form onSubmit={submit}><input name="q" aria-label="Q" /><button>Go</button></form><form onSubmit={old}><input name="q" aria-label="R" defaultValue="z" /><button>Old</button></form><p>{sent}</p></>;
}
export function Native() {
  const [log, setLog] = useState<string[]>([]);
  const add = (x: string) => setLog((l) => [...l, x]);
  const down = (e: KeyboardEvent<HTMLInputElement>) => { if (e.nativeEvent.isComposing) return; e.persist(); add(e.key); if (e.isDefaultPrevented()) add('no'); };
  return <div onKeyDown={(e) => { if (e.isPropagationStopped()) return; add('up ' + e.key); }}><input aria-label="In" onKeyDown={down} onInput={(e) => add((e.nativeEvent as InputEvent).inputType ?? 'none')} /><p onClick={(e) => { e.nativeEvent.stopImmediatePropagation(); add('p'); }}>{log.join(' ')}</p></div>;
}
