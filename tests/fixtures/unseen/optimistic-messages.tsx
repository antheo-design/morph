import { useOptimistic, useRef, useState, startTransition } from 'react';

type Message = { text: string; sending?: boolean };
const deliver = async (text: string) => {
  await new Promise((r) => setTimeout(r, 500));
  return text;
};

export function Thread() {
  const [messages, setMessages] = useState<Message[]>([{ text: 'Hi there' }]);
  const [draft, setDraft] = useState('');
  const [optimistic, addOptimistic] = useOptimistic(messages, (state, text: string) => [...state, { text, sending: true }]);
  const end = useRef<HTMLDivElement>(null);

  const send = () => {
    const text = draft;
    setDraft('');
    startTransition(async () => {
      addOptimistic(text);
      const sent = await deliver(text);
      setMessages((m) => [...m, { text: sent }]);
    });
  };

  return (
    <div className="flex h-96 flex-col">
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {optimistic.map((m, i) => <div key={i} className="w-fit rounded-2xl bg-gray-100 px-3 py-1.5">{m.text}{m.sending && <small> (sending…)</small>}</div>)}
        <div ref={end} />
      </div>
      <div className="flex gap-2 border-t p-2">
        <input className="flex-1 rounded border px-2" aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button disabled={!draft} onClick={send}>Send</button>
      </div>
    </div>
  );
}
