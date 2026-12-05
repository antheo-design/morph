// shadcn/ui's Progress (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo around it.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Progress as ProgressPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function Progress({ className, value, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root data-slot="progress" className={cn('relative h-2 w-full overflow-hidden rounded-full bg-primary/20', className)} {...props}>
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full flex-1 bg-primary transition-all"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };

export function ProgressDemo() {
  const [progress, setProgress] = React.useState(20);
  return (
    <div className="flex w-72 flex-col gap-3 p-4">
      <Progress value={progress} aria-label="Upload" />
      <span className="text-sm">{progress}% uploaded</span>
      <button type="button" className="w-fit rounded-md border px-3 py-1 text-sm" onClick={() => setProgress((p) => Math.min(100, p + 30))}>
        Upload more
      </button>
    </div>
  );
}
