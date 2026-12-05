'use client';

import { useState } from 'react';

export interface PressButtonProps {
  label?: string;
  tone?: 'blue' | 'rose';
  width?: number;
}

/** A Tailwind button with hover and active states and a click counter. */
export default function PressButton({ label = 'Press me', tone = 'blue', width = 160 }: PressButtonProps) {
  const [count, setCount] = useState(0);
  const palette = tone === 'blue' ? 'bg-blue-600 hover:bg-blue-500 active:bg-blue-800' : 'bg-rose-600 hover:bg-rose-500 active:bg-rose-800';
  return (
    <button
      type="button"
      className={`rounded-lg px-5 py-3 text-white font-semibold shadow-md transition-colors duration-200 hover:shadow-xl active:scale-95 ${palette}`}
      style={{ width, letterSpacing: 0.5 }}
      onClick={() => setCount((n) => n + 1)}
    >
      {label}
      {count > 0 && <span className="ml-2 rounded bg-white/20 px-1.5">{count}</span>}
    </button>
  );
}
