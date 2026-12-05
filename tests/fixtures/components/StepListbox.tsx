'use client';

import { useState, type KeyboardEvent } from 'react';

export interface StepListboxProps {
  options?: string[];
}

const OPTIONS = ['Apple', 'Banana', 'Cherry'];

/**
 * A select-like listbox: the trigger opens the list, ArrowDown and ArrowUp move the highlight, Enter picks the
 * highlighted option and closes the list, Escape closes it without picking.
 */
export function StepListbox({ options = OPTIONS }: StepListboxProps) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((highlighted + 1) % options.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((highlighted - 1 + options.length) % options.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      setPicked(options[highlighted] ?? null);
      setOpen(false);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div className="relative h-48 w-56">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Fruit"
        onClick={() => setOpen(!open)}
        onKeyDown={onKeyDown}
        className="flex h-9 w-full items-center justify-between rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900"
      >
        {picked ?? 'Pick a fruit'}
        <span className="text-zinc-400">▾</span>
      </button>
      {open && (
        <ul role="listbox" className="absolute left-0 top-11 w-full rounded-md border border-zinc-200 bg-white p-1 shadow-lg">
          {options.map((option, i) => (
            <li key={option} role="option" aria-selected={i === highlighted} className={`rounded px-2 py-1.5 text-sm ${i === highlighted ? 'bg-indigo-600 text-white' : 'text-zinc-700'}`}>
              {option}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
