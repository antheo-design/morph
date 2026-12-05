// shadcn/ui's DirectionProvider (new-york-v4, MIT, see LICENSE-shadcn.md) and a small demo: a horizontal toggle group
// under a right-to-left provider, whose arrow keys follow the provider's dir. Two changes from shadcn's file: its
// `useDirection` re-export is left out (Radix's hook has no reka-ui part to map to, so a module reading it stays
// refused), and the `direction` alias is typed as its two values (morph types `ComponentProps<typeof Part>['dir']` as an
// HTML attribute's string on Vue, which reka-ui's ConfigProvider does not take).
import * as React from 'react';
import { Direction, ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';
import './theme.css';

function DirectionProvider({
  dir,
  direction,
  children,
}: React.ComponentProps<typeof Direction.DirectionProvider> & {
  direction?: 'ltr' | 'rtl';
}) {
  return <Direction.DirectionProvider dir={direction ?? dir}>{children}</Direction.DirectionProvider>;
}

export { DirectionProvider };

const ITEM = 'inline-flex h-9 min-w-9 items-center justify-center border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

export function DirectionDemo() {
  return (
    <div className="flex flex-col gap-4 p-4">
      <DirectionProvider dir="rtl">
        <ToggleGroupPrimitive.Root type="single" defaultValue="one" aria-label="Steps" className="flex w-fit">
          <ToggleGroupPrimitive.Item value="one" aria-label="One" className={ITEM}>1</ToggleGroupPrimitive.Item>
          <ToggleGroupPrimitive.Item value="two" aria-label="Two" className={ITEM}>2</ToggleGroupPrimitive.Item>
          <ToggleGroupPrimitive.Item value="three" aria-label="Three" className={ITEM}>3</ToggleGroupPrimitive.Item>
        </ToggleGroupPrimitive.Root>
      </DirectionProvider>
    </div>
  );
}
