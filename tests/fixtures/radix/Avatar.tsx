// shadcn/ui's Avatar (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo: an image that loads (a 4x4 PNG written
// inline, no network), one that fails (its fallback stays), and a button that swaps the first to the failing one.
import * as React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Avatar as AvatarPrimitive } from 'radix-ui';
import './theme.css';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

function Avatar({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Root>) {
  return <AvatarPrimitive.Root data-slot="avatar" className={cn('relative flex size-8 shrink-0 overflow-hidden rounded-full', className)} {...props} />;
}

function AvatarImage({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Image>) {
  return <AvatarPrimitive.Image data-slot="avatar-image" className={cn('aspect-square size-full', className)} {...props} />;
}

function AvatarFallback({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Fallback>) {
  return <AvatarPrimitive.Fallback data-slot="avatar-fallback" className={cn('flex size-full items-center justify-center rounded-full bg-muted', className)} {...props} />;
}

export { Avatar, AvatarImage, AvatarFallback };

const BLUE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGNQTX4NRwzEcQBO0hcxU+9NfQAAAABJRU5ErkJggg==';
const BROKEN = 'data:image/png;base64,AAAA';

export function AvatarDemo() {
  const [broken, setBroken] = React.useState(false);
  return (
    <div className="flex items-center gap-4 p-4">
      <Avatar>
        <AvatarImage src={broken ? BROKEN : BLUE} alt="Blue" />
        <AvatarFallback>BL</AvatarFallback>
      </Avatar>
      <Avatar>
        <AvatarImage src={BROKEN} alt="Broken" />
        <AvatarFallback>JD</AvatarFallback>
      </Avatar>
      <button type="button" className="rounded-md border px-2 py-1 text-sm" onClick={() => setBroken(!broken)}>
        {broken ? 'Show the image' : 'Break the image'}
      </button>
    </div>
  );
}
