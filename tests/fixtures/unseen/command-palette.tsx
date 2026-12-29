import { useEffect, useMemo, useRef, useState } from 'react';

type Command = { id: string; label: string; group: string; keys?: string[] };
const commands: Command[] = [
  { id: 'new', label: 'New document', group: 'Create', keys: ['⌘', 'N'] },
  { id: 'settings', label: 'Open settings', group: 'Go to', keys: ['⌘', ','] },
  { id: 'inbox', label: 'Open inbox', group: 'Go to' },
];

export function Palette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [ran, setRan] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOpen((o) => !o); }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
  useEffect(() => { if (open) input.current?.focus(); else setQ(''); }, [open]);

  const groups = useMemo(() => {
    const out: Record<string, Command[]> = {};
    for (const c of commands) if (c.label.toLowerCase().includes(q.toLowerCase())) (out[c.group] ||= []).push(c);
    return out;
  }, [q]);

  return (
    <div className="p-4">
      <button className="flex w-64 items-center justify-between rounded-lg border px-3 py-2 text-sm text-gray-500" aria-label="Search commands" onClick={() => setOpen(true)}>Search… <kbd>⌘K</kbd></button>
      {ran && <p>Ran {ran}</p>}
      {open && (
        <div className="fixed inset-0 z-50 bg-black/30 pt-24" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="mx-auto max-w-lg overflow-hidden rounded-xl bg-white shadow-2xl">
            <input ref={input} className="w-full border-b px-4 py-3 outline-none" placeholder="Type a command" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="max-h-72 overflow-y-auto p-2">
              {Object.keys(groups).length === 0 && <p className="p-4 text-center text-sm">No commands</p>}
              {Object.entries(groups).map(([group, list]) => (
                <div key={group}>
                  <div className="px-2 py-1 text-xs text-gray-400">{group}</div>
                  {list.map((c) => (
                    <button key={c.id} aria-label={c.label} className="flex w-full items-center justify-between rounded px-2 py-2 text-sm hover:bg-gray-100" onClick={() => { setRan(c.label); setOpen(false); }}>
                      <span>{c.label}</span>
                      {c.keys && <span className="flex gap-1">{c.keys.map((k) => <kbd key={k} className="rounded border px-1 text-xs">{k}</kbd>)}</span>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
