// shadcn/ui's AspectRatio (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo around it.
import * as React from 'react';
import { AspectRatio as AspectRatioPrimitive } from 'radix-ui';
import './theme.css';

function AspectRatio({ ...props }: React.ComponentProps<typeof AspectRatioPrimitive.Root>) {
  return <AspectRatioPrimitive.Root data-slot="aspect-ratio" {...props} />;
}

export { AspectRatio };

export function AspectRatioDemo() {
  const [wide, setWide] = React.useState(true);
  return (
    <div className="flex w-72 flex-col gap-4 p-4">
      <button type="button" className="rounded-md border border-input px-2 py-1 text-sm" onClick={() => setWide((w) => !w)}>
        {wide ? 'Make it square' : 'Make it wide'}
      </button>
      <AspectRatio ratio={wide ? 16 / 9 : 1} className="rounded-lg bg-muted">
        <div className="flex h-full w-full items-center justify-center text-sm">{wide ? '16 by 9' : '1 by 1'}</div>
      </AspectRatio>
      <AspectRatio className="rounded-lg bg-accent">
        <div className="flex h-full w-full items-center justify-center text-sm">square by default</div>
      </AspectRatio>
    </div>
  );
}
