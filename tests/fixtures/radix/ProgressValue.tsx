// A Progress that gives the Radix root its value and max (so Radix sets aria-valuenow, aria-valuetext and data-state
// loading / complete), with Tailwind classes that read data-state, and a small demo around it.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Progress as ProgressPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function Meter({ className, value, max = 60, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="meter"
      value={value}
      max={max}
      className={cn('relative h-3 w-full overflow-hidden rounded-full bg-primary/20 data-[state=complete]:bg-accent', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="meter-indicator"
        className="h-full bg-primary data-[state=complete]:bg-destructive data-[state=indeterminate]:w-1/4 data-[state=loading]:w-full"
        style={{ transform: `translateX(-${100 - ((value ?? 0) / max) * 100}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Meter };

export function ProgressValueDemo() {
  const [minutes, setMinutes] = React.useState<number | null>(null);
  return (
    <div className="flex w-72 flex-col gap-3 p-4">
      <Meter value={minutes} aria-label="Workout" />
      <span className="text-sm">{minutes === null ? 'Not started' : `${minutes} of 60 minutes`}</span>
      <button type="button" className="w-fit rounded-md border px-3 py-1 text-sm" onClick={() => setMinutes((m) => Math.min(60, (m ?? 0) + 25))}>
        Add 25 minutes
      </button>
    </div>
  );
}
