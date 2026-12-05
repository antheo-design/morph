// shadcn/ui's Label (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo around it.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Label as LabelPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function Label({ className, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        'flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Label };

export function LabelDemo() {
  const [agreed, setAgreed] = React.useState(false);
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-2">
        <input id="terms" type="checkbox" className="peer size-4" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <Label htmlFor="terms">Accept terms and conditions</Label>
      </div>
      <span className="text-sm">{agreed ? 'Accepted' : 'Not accepted yet'}</span>
      <div className="flex items-center gap-2">
        <input id="closed" type="checkbox" className="peer size-4" disabled />
        <Label htmlFor="closed" className="text-muted-foreground">
          Closed for new sign-ups
        </Label>
      </div>
    </div>
  );
}
