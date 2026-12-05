'use client';

import { useRef, useState } from 'react';

/** A slider whose thumb follows the pointer while it is pressed (pointer capture), from 0 to 100. */
export function DragSlider() {
  const [value, setValue] = useState(20);
  const [dragging, setDragging] = useState(false);
  const track = useRef<HTMLDivElement>(null);

  const valueAt = (clientX: number): number => {
    const box = track.current?.getBoundingClientRect();
    if (!box || box.width === 0) return value;
    return Math.round(Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100)));
  };

  return (
    <div className="flex w-64 flex-col gap-3 rounded-xl bg-white p-4 shadow">
      <span className="text-sm font-medium text-zinc-900">Volume {value}</span>
      <div ref={track} className="relative h-2 rounded-full bg-zinc-200">
        <div className="absolute inset-y-0 left-0 rounded-full bg-emerald-600" style={{ width: `${value}%` }} />
        <div
          role="slider"
          aria-label="Volume"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          tabIndex={0}
          className={`absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-emerald-600 bg-white shadow ${dragging ? 'scale-110' : ''}`}
          style={{ left: `${value}%` }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
          }}
          onPointerMove={(e) => {
            if (dragging) setValue(valueAt(e.clientX));
          }}
          onPointerUp={() => setDragging(false)}
        />
      </div>
    </div>
  );
}
