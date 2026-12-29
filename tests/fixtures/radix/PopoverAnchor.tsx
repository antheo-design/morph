// shadcn/ui's Popover (new-york-v4, MIT, see LICENSE-shadcn.md), placed by its anchor and not by its trigger.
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

function PopoverAnchor({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };

export function PopoverAnchorDemo() {
  const [anchored, setAnchored] = React.useState(true);
  const place = <span className="text-xs">The place</span>;
  return (
    <div className="flex h-80 flex-col items-start gap-3 p-4">
      <button type="button" className="h-8 rounded-md border px-3 text-sm" onClick={() => setAnchored(!anchored)}>
        {anchored ? 'Take the anchor away' : 'Put the anchor back'}
      </button>
      <Popover>
        <PopoverTrigger className="h-9 rounded-md border px-4 text-sm font-medium">Open</PopoverTrigger>
        {anchored ? <PopoverAnchor className="ml-40 flex h-12 w-40 items-center justify-center rounded-md border border-dashed">{place}</PopoverAnchor> : null}
        <PopoverContent align="start">
          <p className="text-sm">Placed by the anchor</p>
        </PopoverContent>
      </Popover>
    </div>
  );
}
