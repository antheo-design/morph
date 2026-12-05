import { useCallback, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clamp, cn } from '@/lib/utils';

export interface RangeSliderProps {
  label: string;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  onValueChange?: (value: number) => void;
}

export function RangeSlider({ label, min = 0, max = 100, step = 1, defaultValue = 50, unit = '', onValueChange }: RangeSliderProps) {
  const id = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [dragging, setDragging] = useState(false);
  const percent = ((value - min) / (max - min)) * 100;

  const commit = useCallback(
    (next: number) => {
      const snapped = clamp(Math.round(next / step) * step, min, max);
      setValue(snapped);
      onValueChange?.(snapped);
    },
    [min, max, step, onValueChange],
  );

  const valueFromPointer = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return value;
    return min + ((clientX - rect.left) / rect.width) * (max - min);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    commit(valueFromPointer(event.clientX));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging) commit(valueFromPointer(event.clientX));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') commit(value + step);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') commit(value - step);
    if (event.key === 'Home') commit(min);
    if (event.key === 'End') commit(max);
  };

  return (
    <div className="w-72 space-y-3">
      <div className="flex items-center justify-between text-sm">
        <span id={id} className="font-medium text-zinc-800">
          {label}
        </span>
        <span className="tabular-nums text-zinc-500">
          {value}
          {unit}
        </span>
      </div>
      <div
        ref={trackRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => setDragging(false)}
        className="relative flex h-5 cursor-pointer touch-none items-center"
      >
        <div className="h-1.5 w-full rounded-full bg-zinc-200">
          <div className="h-full rounded-full bg-zinc-900" style={{ width: `${percent}%` }} />
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-labelledby={id}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          onKeyDown={onKeyDown}
          className={cn(
            'absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-zinc-900 bg-white shadow transition-transform',
            'focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-zinc-200',
            dragging ? 'scale-125' : 'hover:scale-110',
          )}
          style={{ left: `${percent}%` }}
        />
      </div>
    </div>
  );
}
