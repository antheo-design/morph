import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';

export interface Message {
  id: number;
  from: 'me' | 'them';
  text: string;
  time: string;
}

const FIRST: Message[] = [
  { id: 1, from: 'them', text: 'Hey! Are we still on for tomorrow?', time: '10:02' },
  { id: 2, from: 'me', text: 'Yes, 9:30 at the usual place.', time: '10:04' },
  { id: 3, from: 'them', text: 'Great, see you there', time: '10:05' },
];

export function ChatThread({ name = 'Maya Chen', initial = FIRST }: { name?: string; initial?: Message[] }) {
  const [messages, setMessages] = useState(initial);
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  function send() {
    const text = draft.trim();
    if (!text) return;
    setMessages((all) => [...all, { id: all.length + 1, from: 'me', text, time: 'now' }]);
    setDraft('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  }

  return (
    <div className="flex h-[520px] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <div className="flex items-center gap-3 border-b border-zinc-200 px-4 py-3">
        <div className="relative">
          <div className="flex size-9 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700">{name.split(' ').map((part) => part[0]).join('')}</div>
          <span className="absolute bottom-0 right-0 size-2.5 rounded-full border-2 border-white bg-emerald-500" />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold">{name}</div>
          <div className="text-xs text-emerald-600">Online</div>
        </div>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.map((message) => (
          <div key={message.id} className={cn('flex flex-col', message.from === 'me' ? 'items-end' : 'items-start')}>
            <div className={cn('max-w-[80%] rounded-2xl px-3.5 py-2 text-sm', message.from === 'me' ? 'rounded-br-sm bg-blue-600 text-white' : 'rounded-bl-sm bg-zinc-100 text-zinc-900')}>{message.text}</div>
            <span className="mt-1 text-[11px] text-zinc-400">{message.time}</span>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="flex items-center gap-2 border-t border-zinc-200 p-3">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown} placeholder="Write a message" className="h-10 min-w-0 flex-1 rounded-full bg-zinc-100 px-4 text-sm outline-none" />
        <button onClick={send} disabled={!draft.trim()} className="rounded-full bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
          Send
        </button>
      </div>
    </div>
  );
}
