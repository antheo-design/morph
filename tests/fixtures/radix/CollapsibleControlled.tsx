// shadcn/ui's Collapsible wrappers (new-york-v4, MIT, see LICENSE-shadcn.md) and a demo whose parent refuses a change:
// once open, the list stays open (onOpenChange ignores a close), as a controlled Radix part holds the parent's value.
import * as React from 'react';
import { Collapsible as CollapsiblePrimitive } from 'radix-ui';
import './theme.css';

function Collapsible({ ...props }: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

function CollapsibleTrigger({ ...props }: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>) {
  return <CollapsiblePrimitive.CollapsibleTrigger data-slot="collapsible-trigger" {...props} />;
}

function CollapsibleContent({ ...props }: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>) {
  return <CollapsiblePrimitive.CollapsibleContent data-slot="collapsible-content" {...props} />;
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };

export function CollapsibleControlledDemo() {
  const [open, setOpen] = React.useState(false);
  const [asked, setAsked] = React.useState(0);
  return (
    <div className="flex flex-col gap-4 p-4">
      <Collapsible
        open={open}
        onOpenChange={(next) => {
          setAsked(asked + 1);
          if (next) setOpen(true);
        }}
        className="flex w-72 flex-col gap-2"
      >
        <CollapsibleTrigger className="rounded-md border border-input px-2 py-1 text-left text-sm data-[state=open]:bg-accent">Pinned repositories</CollapsibleTrigger>
        <CollapsibleContent className="rounded-md border px-4 py-2 text-sm">radix-ui/primitives</CollapsibleContent>
      </Collapsible>
      <span className="text-sm">{`Asked ${asked} times`}</span>
    </div>
  );
}
