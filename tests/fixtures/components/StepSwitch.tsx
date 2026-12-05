'use client';

import { useState } from 'react';

export interface StepSwitchProps {
  label?: string;
  defaultChecked?: boolean;
}

/** A switch: a click (or Space) turns it on and off; the knob slides and the track darkens. */
export function StepSwitch({ label = 'Wi-Fi', defaultChecked = false }: StepSwitchProps) {
  const [on, setOn] = useState(defaultChecked);
  return (
    <div className="flex w-56 items-center justify-between gap-4 rounded-xl bg-white p-4 shadow">
      <span className="text-sm font-medium text-zinc-900">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => setOn(!on)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${on ? 'bg-emerald-600' : 'bg-zinc-300'}`}
      >
        <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${on ? 'translate-x-5' : 'translate-x-0'}`} />
      </button>
    </div>
  );
}
