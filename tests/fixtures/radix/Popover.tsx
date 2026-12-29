// shadcn/ui's Popover (new-york-v4, MIT, see LICENSE-shadcn.md), one with fields and one with words only.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Popover as PopoverPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function Popover({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({ className, align = 'center', sideOffset = 4, ...props }: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn('z-50 w-48 rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-hidden', className)}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverTrigger, PopoverContent };

export function PopoverDemo() {
  return (
    <div className="flex h-80 items-start gap-3 p-4">
      <Popover>
        <PopoverTrigger className="h-9 rounded-md border px-4 text-sm font-medium">Size</PopoverTrigger>
        <PopoverContent align="start">
          <label className="grid gap-1 text-sm">
            Width
            <input className="h-8 rounded-md border px-2 text-sm outline-none" />
          </label>
        </PopoverContent>
      </Popover>
      <Popover>
        <PopoverTrigger className="h-9 rounded-md border px-4 text-sm font-medium">About</PopoverTrigger>
        <PopoverContent align="start">
          <p className="text-sm">Words only</p>
        </PopoverContent>
      </Popover>
    </div>
  );
}
