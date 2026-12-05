// shadcn/ui's RadioGroup (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo around it.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { CircleIcon } from 'lucide-react';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return <RadioGroupPrimitive.Root data-slot="radio-group" className={cn('grid gap-3', className)} {...props} />;
}

function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        'aspect-square size-4 shrink-0 rounded-full border border-input text-primary shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:ring-destructive/40',
        className,
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator data-slot="radio-group-indicator" className="relative flex items-center justify-center">
        <CircleIcon className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 fill-primary" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
}

export { RadioGroup, RadioGroupItem };

export function RadioGroupDemo() {
  const [plan, setPlan] = React.useState('comfortable');
  return (
    <div className="flex flex-col gap-4 p-4">
      <RadioGroup value={plan} onValueChange={setPlan} aria-label="Spacing">
        <div className="flex items-center gap-3">
          <RadioGroupItem value="default" id="r1" aria-label="Default" />
          <span className="text-sm">Default</span>
        </div>
        <div className="flex items-center gap-3">
          <RadioGroupItem value="comfortable" id="r2" aria-label="Comfortable" />
          <span className="text-sm">Comfortable</span>
        </div>
        <div className="flex items-center gap-3">
          <RadioGroupItem value="compact" id="r3" aria-label="Compact" />
          <span className="text-sm">Compact</span>
        </div>
      </RadioGroup>
      {/* one text node, as Vue and Svelte render it: React's `Chosen: {plan}` is two, which Chrome lays out a subpixel
          apart (98.69% on the widest line, every Radix fact equal); that is morph's text output, not Radix, and is
          reported to the emitters' owners */}
      <span className="text-sm">{`Chosen: ${plan}`}</span>
    </div>
  );
}
