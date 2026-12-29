import { useEffect, useRef, useState } from 'react';
interface Msg { id: number; from: 'me' | 'them'; text: string; at: string }
export function ChatBubbles({ onSend }: { onSend: (text: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ id: 1, from: 'them', text: 'Are we still on for 6?', at: '17:02' }, { id: 2, from: 'me', text: 'Yes! Bringing snacks', at: '17:04' }]);
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs.length]);
  const send = (e: React.FormEvent) => { e.preventDefault(); const text = draft.trim(); if (!text) return; setMsgs((m) => [...m, { id: Date.now(), from: 'me', text, at: 'now' }]); onSend(text); setDraft(''); };
  return (
    <div className="flex h-96 flex-col rounded-xl border bg-white">
      <ul className="flex-1 space-y-2 overflow-y-auto p-4">
        {msgs.map((m) => (
          <li key={m.id} className={m.from === 'me' ? 'flex justify-end' : 'flex justify-start'}>
            <div className={`max-w-[75%] rounded-2xl px-4 py-2 text-sm ${m.from === 'me' ? 'rounded-br-sm bg-blue-600 text-white' : 'rounded-bl-sm bg-gray-100 text-gray-900'}`}>
              <p>{m.text}</p>
              <time className={`mt-1 block text-[10px] ${m.from === 'me' ? 'text-blue-100' : 'text-gray-500'}`}>{m.at}</time>
            </div>
          </li>
        ))}
        <div ref={end} />
      </ul>
      <form onSubmit={send} className="flex gap-2 border-t p-3">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Message" className="flex-1 rounded-full bg-gray-100 px-4 py-2 text-sm outline-none" />
        <button disabled={!draft.trim()} className="rounded-full bg-blue-600 px-4 text-sm font-medium text-white disabled:opacity-40">Send</button>
      </form>
    </div>
  );
}
