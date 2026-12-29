import { useState } from 'react';
import { cn } from '@/lib/cn';

function pagesAround(page: number, last: number): (number | 'gap')[] {
  const near = [1, page - 1, page, page + 1, last].filter((p) => p >= 1 && p <= last);
  const unique = [...new Set(near)];
  return unique.flatMap((p, i) => (i > 0 && p - unique[i - 1]! > 1 ? ['gap' as const, p] : [p]));
}

export function PageNav({ trail = ['Home', 'Library', 'Invoices'], total = 12, onPage }: { trail?: string[]; total?: number; onPage?: (page: number) => void }) {
  const [page, setPage] = useState(1);
  const go = (to: number) => {
    setPage(to);
    onPage?.(to);
  };
  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center text-sm text-stone-500">
          {trail.map((name, i) => {
            const last = i === trail.length - 1;
            return (
              <li key={name} className="flex items-center">
                {i > 0 && <span className="mx-2 select-none text-stone-300">/</span>}
                {last ? (
                  <span aria-current="page" className="font-medium text-stone-900">{name}</span>
                ) : (
                  <a href={`https://example.com/${name.toLowerCase()}`} className="hover:text-stone-900">{name}</a>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      <p className="text-sm">Page {page} of {total}</p>
      <nav aria-label="Pagination" className="flex items-center gap-1">
        <button type="button" onClick={() => go(page - 1)} disabled={page === 1} className="rounded px-2 py-1 text-sm disabled:opacity-30">Previous</button>
        {pagesAround(page, total).map((p, i) =>
          p === 'gap' ? (
            <span key={`gap${i}`} className="px-1 text-stone-400">…</span>
          ) : (
            <button key={p} type="button" aria-label={`Page ${p}`} aria-current={p === page ? 'page' : undefined} onClick={() => go(p)} className={cn('h-8 w-8 rounded text-sm', p === page ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100')}>
              {p}
            </button>
          ),
        )}
        <button type="button" onClick={() => go(page + 1)} disabled={page === total} className="rounded px-2 py-1 text-sm disabled:opacity-30">Next</button>
      </nav>
    </div>
  );
}
