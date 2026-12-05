// shadcn/ui's Collapsible (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo around it.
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

export function CollapsibleDemo() {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="flex flex-col gap-4 p-4">
      <Collapsible open={open} onOpenChange={setOpen} className="flex w-72 flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <span className="text-sm font-semibold">Starred repositories</span>
          <CollapsibleTrigger className="rounded-md border border-input px-2 py-1 text-sm data-[state=open]:bg-accent">{open ? 'Hide' : 'Show all'}</CollapsibleTrigger>
        </div>
        <div className="rounded-md border px-4 py-2 text-sm">radix-ui/primitives</div>
        <CollapsibleContent className="flex flex-col gap-2">
          <div className="rounded-md border px-4 py-2 text-sm">radix-ui/colors</div>
          <div className="rounded-md border px-4 py-2 text-sm">stitches/react</div>
        </CollapsibleContent>
      </Collapsible>
      <Collapsible defaultOpen className="flex w-72 flex-col gap-2">
        <CollapsibleTrigger className="rounded-md border border-input px-2 py-1 text-left text-sm">Release notes</CollapsibleTrigger>
        <CollapsibleContent className="rounded-md border px-4 py-2 text-sm">Version 2 brings a quieter look.</CollapsibleContent>
      </Collapsible>
    </div>
  );
}
