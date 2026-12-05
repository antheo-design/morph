import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn, formatNumber } from '@/lib/utils';

export type Invoice = {
  id: string;
  customer: string;
  status: 'paid' | 'pending' | 'overdue';
  amount: number;
  date: string;
};

type SortKey = 'customer' | 'amount' | 'date';
type SortState = { key: SortKey; direction: 'asc' | 'desc' } | null;

const statusStyles: Record<Invoice['status'], string> = {
  paid: 'bg-emerald-50 text-emerald-700',
  pending: 'bg-amber-50 text-amber-700',
  overdue: 'bg-red-50 text-red-700',
};

const columns: { key: SortKey | 'status'; label: string; sortable: boolean; align?: 'right' }[] = [
  { key: 'customer', label: 'Customer', sortable: true },
  { key: 'status', label: 'Status', sortable: false },
  { key: 'date', label: 'Date', sortable: true },
  { key: 'amount', label: 'Amount', sortable: true, align: 'right' },
];

export interface DataTableProps {
  rows: Invoice[];
  selectable?: boolean;
}

export function DataTable({ rows, selectable = true }: DataTableProps) {
  const [sort, setSort] = useState<SortState>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const result = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sort.direction === 'asc' ? result : -result;
    });
    return copy;
  }, [rows, sort]);

  const allSelected = rows.length > 0 && selected.size === rows.length;

  function toggleSort(key: SortKey) {
    setSort((prev) => (prev?.key !== key ? { key, direction: 'asc' } : prev.direction === 'asc' ? { key, direction: 'desc' } : null));
  }

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  }

  return (
    <div className="w-[460px] overflow-hidden rounded-lg border border-zinc-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
          <tr>
            {selectable && (
              <th className="w-10 px-3 py-2.5">
                <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-zinc-900" />
              </th>
            )}
            {columns.map((col) => {
              const active = sort?.key === col.key;
              const Icon = !active ? ArrowUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown;
              return (
                <th key={col.key} className={cn('px-3 py-2.5 font-medium', col.align === 'right' && 'text-right')}>
                  {col.sortable ? (
                    <button type="button" onClick={() => toggleSort(col.key as SortKey)} className="inline-flex items-center gap-1 hover:text-zinc-900">
                      {col.label}
                      <Icon className={cn('h-3 w-3', !active && 'opacity-40')} />
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {sorted.map((row) => (
            <tr key={row.id} className={cn('transition-colors hover:bg-zinc-50', selected.has(row.id) && 'bg-zinc-50')}>
              {selectable && (
                <td className="px-3 py-2.5">
                  <input type="checkbox" aria-label={`Select ${row.customer}`} checked={selected.has(row.id)} onChange={() => toggleRow(row.id)} className="h-4 w-4 accent-zinc-900" />
                </td>
              )}
              <td className="px-3 py-2.5 font-medium text-zinc-900">{row.customer}</td>
              <td className="px-3 py-2.5">
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium capitalize', statusStyles[row.status])}>{row.status}</span>
              </td>
              <td className="px-3 py-2.5 text-zinc-500">{row.date}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-zinc-900">{formatNumber(row.amount, { style: 'currency', currency: 'USD' })}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected.size > 0 && <div className="border-t border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600">{selected.size} selected</div>}
    </div>
  );
}
