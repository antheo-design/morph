// Radix's DirectionProvider written where its parts are (no wrapper component) and a small demo: a horizontal toggle
// group under a right-to-left provider, whose arrow keys follow the provider's dir (the demo of Direction.tsx, MIT, see
// LICENSE-shadcn.md, with shadcn's wrapper left out: Angular cannot convert a provider whose children are projected).
import * as React from 'react';
import { Direction, ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';
import './theme.css';



const ITEM = 'inline-flex h-9 min-w-9 items-center justify-center border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

export function DirectionDirectDemo() {
  return (
    <div className="flex flex-col gap-4 p-4">
      <Direction.DirectionProvider dir="rtl">
        <ToggleGroupPrimitive.Root type="single" defaultValue="one" aria-label="Steps" className="flex w-fit">
          <ToggleGroupPrimitive.Item value="one" aria-label="One" className={ITEM}>1</ToggleGroupPrimitive.Item>
          <ToggleGroupPrimitive.Item value="two" aria-label="Two" className={ITEM}>2</ToggleGroupPrimitive.Item>
          <ToggleGroupPrimitive.Item value="three" aria-label="Three" className={ITEM}>3</ToggleGroupPrimitive.Item>
        </ToggleGroupPrimitive.Root>
      </Direction.DirectionProvider>
    </div>
  );
}
