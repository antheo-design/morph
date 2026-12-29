import { useMemo, useState } from 'react';
import { cn } from '@/lib/cn';

interface Member {
  id: number;
  name: string;
  email: string;
  role: 'Owner' | 'Admin' | 'Member';
  spend: number;
}

const MEMBERS: Member[] = [
  { id: 1, name: 'Ada Osei', email: 'ada@acme.co', role: 'Owner', spend: 420 },
  { id: 2, name: 'Ben Ruiz', email: 'ben@acme.co', role: 'Member', spend: 96.5 },
  { id: 3, name: 'Chloe Park', email: 'chloe@acme.co', role: 'Admin', spend: 1280 },
];

type SortKey = 'name' | 'spend';

const ROLE_STYLES: Record<Member['role'], string> = {
  Owner: 'bg-amber-100 text-amber-800',
  Admin: 'bg-sky-100 text-sky-800',
  Member: 'bg-zinc-100 text-zinc-700',
};

export function TeamTable({ members = MEMBERS }: { members?: Member[] }) {
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'name', down: false });
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const rows = useMemo(
    () =>
      [...members].sort((a, b) => {
        const order = sort.key === 'name' ? a.name.localeCompare(b.name) : a.spend - b.spend;
        return sort.down ? -order : order;
      }),
    [members, sort],
  );
  const all = selected.size === members.length;

  const sortBy = (key: SortKey) => setSort((now) => ({ key, down: now.key === key ? !now.down : false }));
  const toggle = (id: number) =>
    setSelected((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="overflow-hidden rounded-lg border border-zinc-200">
      {selected.size > 0 && (
        <div className="flex items-center justify-between bg-indigo-50 px-4 py-2 text-sm text-indigo-900">
          <span>{selected.size} selected</span>
          <button className="font-medium" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <th scope="col" className="w-10 px-4 py-3">
                <input type="checkbox" aria-label="Select all" checked={all} onChange={() => setSelected(all ? new Set() : new Set(members.map((m) => m.id)))} />
              </th>
              <th scope="col" className="px-4 py-3">
                <button onClick={() => sortBy('name')} className="font-semibold uppercase">
                  Name {sort.key === 'name' && (sort.down ? '↓' : '↑')}
                </button>
              </th>
              <th scope="col" className="px-4 py-3">Role</th>
              <th scope="col" className="px-4 py-3 text-right">
                <button onClick={() => sortBy('spend')} className="font-semibold uppercase">
                  Spend {sort.key === 'spend' && (sort.down ? '↓' : '↑')}
                </button>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {rows.map((member) => (
              <tr key={member.id} className={cn('hover:bg-zinc-50', selected.has(member.id) && 'bg-indigo-50/50')}>
                <td className="px-4 py-3">
                  <input type="checkbox" aria-label={`Select ${member.name}`} checked={selected.has(member.id)} onChange={() => toggle(member.id)} />
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium text-zinc-900">{member.name}</div>
                  <div className="text-zinc-500">{member.email}</div>
                </td>
                <td className="px-4 py-3">
                  <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', ROLE_STYLES[member.role])}>{member.role}</span>
                </td>
                <td className="px-4 py-3 text-right tabular-nums">${member.spend.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
