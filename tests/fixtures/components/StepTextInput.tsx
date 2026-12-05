'use client';

import { useState } from 'react';

export interface StepTextInputProps {
  label?: string;
}

/** A text input whose value is shown elsewhere: what is typed appears in the greeting below it. */
export function StepTextInput({ label = 'Your name' }: StepTextInputProps) {
  const [name, setName] = useState('');
  return (
    <div className="flex w-72 flex-col gap-2 rounded-xl bg-white p-4 shadow">
      <label htmlFor="step-name" className="text-sm font-medium text-zinc-800">
        {label}
      </label>
      <input id="step-name" value={name} onChange={(e) => setName(e.target.value)} className="h-9 rounded-md border border-zinc-300 px-3 text-sm outline-none" />
      <p className="text-lg font-semibold text-indigo-700">{name ? `Hello, ${name}!` : 'Nobody yet'}</p>
    </div>
  );
}
