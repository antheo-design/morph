import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

interface Todo {
  id: number;
  text: string;
  done: boolean;
}

const TodoRow = memo(function TodoRow({ todo, onToggle, onRemove }: { todo: Todo; onToggle: (id: number) => void; onRemove: (id: number) => void }) {
  return (
    <li className="group flex items-center gap-3 px-4 py-2 odd:bg-white even:bg-slate-50">
      <label className="flex flex-1 items-center gap-3">
        <input type="checkbox" checked={todo.done} onChange={() => onToggle(todo.id)} className="peer sr-only" />
        <span className="flex size-5 items-center justify-center rounded border border-slate-300 text-xs text-transparent peer-checked:border-teal-600 peer-checked:bg-teal-600 peer-checked:text-white">✓</span>
        <span className={cn('text-sm', todo.done && 'text-slate-400 line-through')}>{todo.text}</span>
      </label>
      <button onClick={() => onRemove(todo.id)} aria-label={`Delete ${todo.text}`} className="text-slate-400 opacity-0 group-hover:opacity-100">🗑</button>
    </li>
  );
});

export function TodoApp({ initial = ['Buy milk', 'Call the bank'] }: { initial?: string[] }) {
  const [todos, setTodos] = useState<Todo[]>(() => initial.map((text, id) => ({ id, text, done: false })));
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');
  const nextId = useRef(initial.length);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
  }, []);

  const toggle = useCallback((id: number) => setTodos((all) => all.map((t) => (t.id === id ? { ...t, done: !t.done } : t))), []);
  const remove = useCallback((id: number) => setTodos((all) => all.filter((t) => t.id !== id)), []);

  const shown = useMemo(() => todos.filter((t) => filter === 'all' || (filter === 'done') === t.done), [todos, filter]);
  const left = todos.filter((t) => !t.done).length;

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200">
      <input
        ref={field}
        aria-label="New task"
        placeholder="What needs to be done?"
        className="w-full border-b border-slate-200 px-4 py-3 text-base"
        onKeyDown={(e) => {
          const text = e.currentTarget.value.trim();
          if (e.key !== 'Enter' || !text) return;
          setTodos((all) => [...all, { id: nextId.current++, text, done: false }]);
          e.currentTarget.value = '';
        }}
      />
      <ul>
        {shown.map((todo) => (
          <TodoRow key={todo.id} todo={todo} onToggle={toggle} onRemove={remove} />
        ))}
      </ul>
      <footer className="flex items-center justify-between px-4 py-2 text-xs text-slate-500">
        <span>
          <strong>{left}</strong> {left === 1 ? 'item' : 'items'} left
        </span>
        <span className="flex gap-2">
          {(['all', 'open', 'done'] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={cn('rounded px-2 py-1 capitalize', filter === f && 'bg-slate-200 text-slate-900')}>{f}</button>
          ))}
        </span>
      </footer>
    </div>
  );
}
