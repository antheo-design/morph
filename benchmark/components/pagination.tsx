import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

type PageItem = number | 'ellipsis';

function getPageItems(current: number, total: number, siblings: number): PageItem[] {
  const totalShown = siblings * 2 + 5;
  if (total <= totalShown) return Array.from({ length: total }, (_, i) => i + 1);

  const left = Math.max(current - siblings, 1);
  const right = Math.min(current + siblings, total);
  const showLeftDots = left > 2;
  const showRightDots = right < total - 1;

  if (!showLeftDots && showRightDots) {
    const count = 3 + siblings * 2;
    return [...Array.from({ length: count }, (_, i) => i + 1), 'ellipsis', total];
  }
  if (showLeftDots && !showRightDots) {
    const count = 3 + siblings * 2;
    return [1, 'ellipsis', ...Array.from({ length: count }, (_, i) => total - count + i + 1)];
  }
  return [1, 'ellipsis', ...Array.from({ length: right - left + 1 }, (_, i) => left + i), 'ellipsis', total];
}

export interface PaginationProps {
  totalPages: number;
  page?: number;
  defaultPage?: number;
  siblings?: number;
  onPageChange?: (page: number) => void;
}

export function Pagination({ totalPages, page, defaultPage = 1, siblings = 1, onPageChange }: PaginationProps) {
  const [internalPage, setInternalPage] = useState(defaultPage);
  const current = page ?? internalPage;
  const items = useMemo(() => getPageItems(current, totalPages, siblings), [current, totalPages, siblings]);

  const goTo = (next: number) => {
    if (next < 1 || next > totalPages || next === current) return;
    if (page === undefined) setInternalPage(next);
    onPageChange?.(next);
  };

  const base = 'inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm font-medium transition-colors';

  return (
    <nav aria-label="Pagination" className="flex items-center gap-1">
      <button type="button" onClick={() => goTo(current - 1)} disabled={current === 1} className={cn(base, 'gap-1 text-zinc-700 hover:bg-zinc-100 disabled:opacity-40')}>
        <ChevronLeft className="h-4 w-4" />
        Prev
      </button>
      {items.map((item, index) =>
        item === 'ellipsis' ? (
          <span key={`dots-${index}`} className="px-1 text-zinc-400">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            aria-current={item === current ? 'page' : undefined}
            onClick={() => goTo(item)}
            className={cn(base, item === current ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:bg-zinc-100')}
          >
            {item}
          </button>
        ),
      )}
      <button type="button" onClick={() => goTo(current + 1)} disabled={current === totalPages} className={cn(base, 'gap-1 text-zinc-700 hover:bg-zinc-100 disabled:opacity-40')}>
        Next
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}
