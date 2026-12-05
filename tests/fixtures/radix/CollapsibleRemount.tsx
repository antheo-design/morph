// shadcn/ui's Collapsible wrappers (new-york-v4, MIT, see LICENSE-shadcn.md) and a demo whose content holds a text field:
// Radix removes a closed content's children, so what was typed is gone when it opens again.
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


export function CollapsibleRemountDemo() {
  return (
    <div className="flex flex-col gap-4 p-4">
      <Collapsible defaultOpen className="flex w-72 flex-col gap-2">
        <CollapsibleTrigger className="rounded-md border border-input px-2 py-1 text-left text-sm data-[state=open]:bg-accent">Note</CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-2">
          <input aria-label="Note text" className="rounded-md border px-2 py-1 text-sm" />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
