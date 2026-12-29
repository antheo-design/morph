import { useState } from 'react';
const steps = ['Cart', 'Address', 'Payment', 'Review'];
export function Stepper({ onDone }: { onDone: () => void }) {
  const [at, setAt] = useState(0);
  return (
    <div className="p-4 text-gray-700">
      <ol className="flex items-center">
        {steps.map((s, i) => {
          const state = i < at ? 'done' : i === at ? 'now' : 'next';
          return (
            <li key={s} data-state={state} className="group flex flex-1 items-center last:flex-none">
              <span className="flex size-8 items-center justify-center rounded-full border text-sm group-data-[state=done]:border-green-600 group-data-[state=done]:bg-green-600 group-data-[state=done]:text-white group-data-[state=now]:border-blue-600 group-data-[state=now]:text-blue-600">{state === 'done' ? '✓' : i + 1}</span>
              <span className="ml-2 text-xs group-data-[state=next]:text-gray-400 group-data-[state=now]:font-semibold">{s}</span>
              {i < steps.length - 1 && <span className="mx-2 h-px flex-1 bg-gray-200 group-data-[state=done]:bg-green-600" />}
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex gap-2">
        <button onClick={() => setAt((n) => Math.max(0, n - 1))} disabled={at === 0} className="rounded border px-3 py-1 text-sm disabled:text-gray-300">Back</button>
        <button onClick={() => (at === steps.length - 1 ? onDone() : setAt((n) => n + 1))} className="rounded bg-blue-600 px-3 py-1 text-sm text-white">{at === steps.length - 1 ? 'Place order' : 'Continue'}</button>
      </div>
    </div>
  );
}
