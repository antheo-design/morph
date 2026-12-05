// shadcn/ui's Separator (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo around it.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Separator as SeparatorPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function Separator({ className, orientation = 'horizontal', decorative = true, ...props }: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn('shrink-0 bg-border data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px', className)}
      {...props}
    />
  );
}

export { Separator };

export function SeparatorDemo() {
  const [row, setRow] = React.useState(false);
  const orientation = row ? 'vertical' : 'horizontal';
  return (
    <div className="flex flex-col gap-4 p-4">
      <button type="button" className="rounded-md border px-3 py-1 text-sm" onClick={() => setRow(!row)}>
        {row ? 'Stack them' : 'Line them up'}
      </button>
      <div className={row ? 'flex h-5 items-center gap-4 text-sm' : 'flex w-48 flex-col gap-2 text-sm'}>
        <span>Blog</span>
        <Separator orientation={orientation} />
        <span>Docs</span>
        <Separator orientation={orientation} decorative={false} className="bg-primary" />
        <span>Source</span>
      </div>
    </div>
  );
}
