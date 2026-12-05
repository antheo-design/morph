// A demo of shadcn/ui's ToggleGroup (ToggleGroupSplitUi.tsx, MIT, see LICENSE-shadcn.md) rendered from another file: a
// multiple group, controlled, with its orientation given.
import * as React from 'react';
import { ToggleGroup, ToggleGroupItem } from './ToggleGroupSplitUi';
import './theme.css';

export function ToggleGroupSplitDemo() {
  const [styles, setStyles] = React.useState<string[]>(['bold']);
  return (
    <div className="flex flex-col gap-4 p-4">
      <ToggleGroup type="multiple" orientation="horizontal" value={styles} onValueChange={setStyles} variant="outline" aria-label="Text style">
        <ToggleGroupItem value="bold" aria-label="Bold" variant="outline">B</ToggleGroupItem>
        <ToggleGroupItem value="italic" aria-label="Italic" variant="outline">I</ToggleGroupItem>
        <ToggleGroupItem value="underline" aria-label="Underline" variant="outline">U</ToggleGroupItem>
      </ToggleGroup>
      <span className="text-sm">{`Styles: ${styles.join(', ') || 'none'}`}</span>
    </div>
  );
}
