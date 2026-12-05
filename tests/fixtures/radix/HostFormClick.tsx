// A Radix Toggle wrapper written as shadcn writes its wrappers (all props spread onto the part), given a click handler by
// its caller: React spreads it onto the part's button, so each click runs it. The box below changes colour with each
// click, so a handler that does not run shows in the pixels, not only in a line of text.
import * as React from 'react';
import { Toggle as TogglePrimitive } from 'radix-ui';
import './theme.css';

export function Toggle({ ...props }: React.ComponentProps<typeof TogglePrimitive.Root>) {
  return <TogglePrimitive.Root data-slot="toggle" {...props} />;
}

export function HostFormClickDemo() {
  const [count, setCount] = React.useState(0);
  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <Toggle aria-label="Bold" className="h-9 rounded-md border px-3 text-sm data-[state=on]:bg-accent" onClick={() => setCount(count + 1)}>
        Bold
      </Toggle>
      <div className={count % 2 === 1 ? 'h-16 w-40 rounded-md bg-primary' : 'h-16 w-40 rounded-md bg-muted'} />
      <span className="text-sm">{`Clicks ${count}`}</span>
    </div>
  );
}
