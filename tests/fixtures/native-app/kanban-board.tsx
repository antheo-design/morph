import { useState } from 'react';

const COLUMNS = ['To do', 'Doing', 'Done'] as const;
type Column = (typeof COLUMNS)[number];
interface Task {
  id: number;
  title: string;
  column: Column;
  labels?: string[];
}

const TASKS: Task[] = [
  { id: 1, title: 'Write the brief', column: 'To do', labels: ['docs'] },
  { id: 2, title: 'Fix the login redirect', column: 'Doing', labels: ['bug', 'web'] },
  { id: 3, title: 'Ship dark mode', column: 'Done' },
];

export function KanbanBoard({ initial = TASKS }: { initial?: Task[] }) {
  const [tasks, setTasks] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');

  const add = () => {
    if (!title.trim()) return;
    setTasks([...tasks, { id: Math.max(0, ...tasks.map((t) => t.id)) + 1, title: title.trim(), column: 'To do' }]);
    setTitle('');
    setAdding(false);
  };

  return (
    <div className="flex snap-x snap-mandatory gap-4 overflow-x-auto p-4">
      {COLUMNS.map((column) => {
        const cards = tasks.filter((t) => t.column === column);
        return (
          <section key={column} className="flex w-72 shrink-0 snap-center flex-col rounded-lg bg-slate-100 p-3">
            <h3 className="mb-3 flex items-center text-sm font-semibold text-slate-700">
              {column}
              <span className="ml-auto rounded bg-slate-200 px-1.5 text-xs font-normal">{cards.length}</span>
            </h3>
            <div className="flex flex-col gap-2">
              {cards.map((task) => (
                <div key={task.id} className="rounded-md bg-white p-3 shadow-sm">
                  <p className="line-clamp-2 text-sm">{task.title}</p>
                  {task.labels && (
                    <div className="mt-2 flex gap-1">
                      {task.labels.map((label) => (
                        <span key={label} className="rounded-sm bg-blue-100 px-1.5 text-[11px] text-blue-800">{label}</span>
                      ))}
                    </div>
                  )}
                  <select
                    aria-label={`Move ${task.title}`}
                    value={task.column}
                    onChange={(e) => {
                      const to = e.target.value as Column;
                      setTasks((all) => all.map((t) => (t.id === task.id ? { ...t, column: to } : t)));
                    }}
                    className="mt-2 w-full rounded border border-slate-200 text-xs"
                  >
                    {COLUMNS.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </div>
              ))}
              {cards.length === 0 && <p className="py-4 text-center text-xs text-slate-400">Nothing here</p>}
            </div>
            {column === 'To do' &&
              (adding ? (
                <div className="mt-2">
                  <textarea autoFocus placeholder="What needs doing?" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full rounded border border-slate-300 p-2 text-sm" />
                  <button onClick={add} className="rounded bg-blue-600 px-3 py-1 text-sm text-white">Add card</button>
                  <button onClick={() => setAdding(false)} className="ml-2 text-sm text-slate-500">Cancel</button>
                </div>
              ) : (
                <button onClick={() => setAdding(true)} className="mt-2 text-left text-sm text-slate-500">+ Add a card</button>
              ))}
          </section>
        );
      })}
    </div>
  );
}
