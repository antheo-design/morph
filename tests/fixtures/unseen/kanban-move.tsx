import { useReducer } from 'react';
type Col = 'todo' | 'doing' | 'done';
const COLS: { id: Col; title: string; dot: string }[] = [{ id: 'todo', title: 'To do', dot: 'bg-zinc-400' }, { id: 'doing', title: 'In progress', dot: 'bg-amber-500' }, { id: 'done', title: 'Done', dot: 'bg-emerald-500' }];
interface Task { id: string; title: string; col: Col; tags: string[] }
const start: Task[] = [{ id: 'a', title: 'Draft copy', col: 'todo', tags: ['Writing'] }, { id: 'b', title: 'Fix login', col: 'doing', tags: ['Bug', 'Urgent'] }];
function reduce(state: Task[], action: { id: string; by: 1 | -1 }): Task[] {
  return state.map((t) => { if (t.id !== action.id) return t; const i = COLS.findIndex((c) => c.id === t.col) + action.by; const next = COLS[Math.min(COLS.length - 1, Math.max(0, i))]; return next ? { ...t, col: next.id } : t; });
}
export function KanbanMove() {
  const [tasks, move] = useReducer(reduce, start);
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {COLS.map((c) => {
        const mine = tasks.filter((t) => t.col === c.id);
        return (
          <section key={c.id} className="rounded-lg bg-zinc-100 p-3">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-700"><i className={`size-2 rounded-full ${c.dot}`} />{c.title}<span className="ml-auto font-normal text-zinc-400">{mine.length}</span></h2>
            {mine.length === 0 && <p className="py-6 text-center text-xs text-zinc-400">Empty</p>}
            {mine.map((t) => (
              <div key={t.id} className="mb-2 rounded-md bg-white p-3 shadow-sm last:mb-0">
                <p className={`text-sm ${t.col === 'done' ? 'text-zinc-400 line-through' : 'text-zinc-900'}`}>{t.title}</p>
                <div className="mt-2 flex flex-wrap gap-1">{t.tags.map((g) => <span key={g} className={`rounded px-1.5 py-0.5 text-[11px] ${g === 'Urgent' ? 'bg-red-100 text-red-700' : 'bg-zinc-100 text-zinc-600'}`}>{g}</span>)}</div>
                <div className="mt-2 flex justify-between text-xs text-zinc-500"><button aria-label={`Move ${t.title} back`} disabled={t.col === 'todo'} onClick={() => move({ id: t.id, by: -1 })} className="disabled:invisible">Back</button><button aria-label={`Move ${t.title} on`} disabled={t.col === 'done'} onClick={() => move({ id: t.id, by: 1 })}>Next</button></div>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
