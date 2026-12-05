'use client';

import { useEffect, useState } from 'react';

export interface StepDialogProps {
  title?: string;
}

/** A dialog: the trigger opens it, Escape or Close closes it. Escape is heard on the window while it is open. */
export function StepDialog({ title = 'Delete project?' }: StepDialogProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="flex h-56 w-80 items-start justify-center">
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className="rounded-md bg-rose-600 px-4 py-2 text-sm font-semibold text-white">
        Delete
      </button>
      {open && (
        <div className="fixed inset-0 flex items-center justify-center bg-zinc-950/40 p-4">
          <div role="dialog" aria-modal="true" aria-label={title} className="w-72 rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
            <p className="mt-1 text-sm text-zinc-600">This cannot be undone.</p>
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm">
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
