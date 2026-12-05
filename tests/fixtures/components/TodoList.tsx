'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export interface TodoItem {
  id: string;
  text: string;
  done?: boolean;
}

export interface TodoListProps {
  items: TodoItem[];
  title?: ReactNode;
  className?: string;
  gap?: number;
  onToggle?: (id: string) => void;
  children?: ReactNode;
}

/** Props with defaults, state, a memo, a DOM ref, a timer ref, an effect with cleanup, a list and conditionals. */
export function TodoList({ items, title = 'Todo', className, gap = 8, onToggle, children }: TodoListProps) {
  const [filter, setFilter] = useState<'all' | 'open'>('all');
  const listRef = useRef<HTMLUListElement>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [ticks, setTicks] = useState(0);
  const visible = useMemo(() => (filter === 'all' ? items : items.filter((i) => !i.done)), [items, filter]);
  const remaining = items.filter((i) => !i.done).length;

  useEffect(() => {
    timer.current = setInterval(() => setTicks((t) => t + 1), 1000);
    const onResize = () => listRef.current?.scrollTo(0, 0);
    window.addEventListener('resize', onResize);
    return () => {
      if (timer.current) clearInterval(timer.current);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  if (!items.length) return <p className="text-zinc-400">Nothing to do</p>;

  return (
    <section className={className}>
      <h2 className="font-bold">{title}</h2>
      <ul ref={listRef} style={{ display: 'grid', gap, opacity: 0.95 }}>
        {visible.map((item) => (
          <li key={item.id} className={item.done ? 'line-through' : undefined} onClick={() => onToggle?.(item.id)}>
            {item.text}
          </li>
        ))}
      </ul>
      <footer>
        {remaining > 0 ? <span>{remaining} left</span> : <span>All done</span>}
        <button type="button" onClick={() => setFilter(filter === 'all' ? 'open' : 'all')}>
          {filter === 'all' ? 'Hide done' : 'Show all'}
        </button>
        <small>{ticks}s</small>
      </footer>
      {children}
    </section>
  );
}
