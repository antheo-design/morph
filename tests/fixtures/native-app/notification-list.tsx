import { useState } from 'react';
import clsx from 'clsx';

interface Item {
  id: number;
  who: string;
  what: string;
  where?: string;
  time: string;
  read: boolean;
}

const START: Item[] = [
  { id: 1, who: 'Priya', what: 'commented on', where: 'Q3 roadmap', time: '2m', read: false },
  { id: 2, who: 'Leo', what: 'invited you to', where: 'Design crit', time: '1h', read: false },
  { id: 3, who: 'Billing', what: 'sent your receipt', time: '1d', read: true },
];

const TABS = ['All', 'Unread'] as const;

export function NotificationList({ items = START }: { items?: Item[] }) {
  const [list, setList] = useState(items);
  const [tab, setTab] = useState<(typeof TABS)[number]>('All');
  const unread = list.filter((n) => !n.read).length;
  const shown = tab === 'All' ? list : list.filter((n) => !n.read);

  return (
    <section aria-label="Notifications" className="w-full max-w-sm rounded-xl bg-white shadow-lg ring-1 ring-black/5">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="text-sm font-semibold">
          Notifications {unread > 0 && <span className="ml-1 rounded-full bg-rose-500 px-1.5 text-xs text-white">{unread}</span>}
        </h2>
        <button type="button" onClick={() => setList((all) => all.map((n) => ({ ...n, read: true })))} disabled={!unread} className="text-xs font-medium text-indigo-600 disabled:text-zinc-400">
          Mark all as read
        </button>
      </div>
      <div role="tablist" className="mt-2 flex gap-4 border-b border-zinc-200 px-4">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={clsx('-mb-px border-b-2 py-2 text-sm', tab === t ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-zinc-500')}>
            {t}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="p-8 text-center text-sm text-zinc-500">You are all caught up.</p>
      ) : (
        <ul className="max-h-80 overflow-auto">
          {shown.map((n) => (
            <li key={n.id} className="border-b border-zinc-100 last:border-0">
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  setList((all) => all.map((m) => (m.id === n.id ? { ...m, read: true } : m)));
                }}
                className="flex items-start gap-3 px-4 py-3 hover:bg-zinc-50"
              >
                <span aria-hidden className={clsx('mt-1.5 h-2 w-2 flex-none rounded-full', n.read ? 'bg-transparent' : 'bg-indigo-500')} />
                <span className="flex-1 text-sm text-zinc-700">
                  <span className="font-medium text-zinc-900">{n.who}</span> {n.what}
                  {n.where && (
                    <>
                      {' '}
                      <em className="not-italic text-indigo-600">{n.where}</em>
                    </>
                  )}
                </span>
                <time className="text-xs text-zinc-400">{n.time}</time>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
