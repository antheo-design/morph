import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { VUE_RADIX } from '../../src/targets/vue/radix/index.js';
import type { Diagnostic, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, PACKAGE_ROOT } from '../helpers.js';

/**
 * Radix primitives converted to reka-ui for Vue (ir/radix, targets/vue/radix): both import forms, parts renamed, props
 * and callbacks renamed (controlled and uncontrolled), asChild, a wrapper's rest props spread onto a part, and the honest
 * boundary (an unmapped package, part or prop is refused, never dropped). Angular still refuses every Radix import.
 */

/** Compiles one file in a throwaway project inside the package, so radix-ui and reka-ui resolve for the type check. */
async function compileOne(source: string, targets: Target[] = ['vue']): Promise<Map<Target, TargetResult>> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.radix-vue-test-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Demo.tsx'), source);
    const r = await compile(join(dir, 'Demo.tsx'), { targets });
    return new Map(r.targets.map((x) => [x.target, x]));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

function vueOf(results: Map<Target, TargetResult>): { result: TargetResult; code: string } {
  const result = results.get('vue');
  assert.ok(result);
  return { result, code: result.files.map((f) => `// ${f.path}\n${f.contents}`).join('\n') };
}

/** The names a file imports (values) from reka-ui, sorted. */
function rekaImports(code: string): string[] {
  const m = /import \{([^}]*)\} from 'reka-ui';/.exec(code);
  return (m?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean).sort();
}

/** No error, no type error, every file through the real Vue compiler. */
function assertClean(result: TargetResult): void {
  const bad = result.diagnostics.filter((d: Diagnostic) => d.severity === 'error' || d.code === 'type-error');
  assert.deepEqual(bad, []);
  assertAllCompile('vue', result.files);
}

const SWITCH_NAMESPACE = `import * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';

export function Demo() {
  const [on, setOn] = React.useState(false);
  return (
    <div>
      <SwitchPrimitive.Root className="switch" data-slot="switch" aria-label="Wi-Fi" checked={on} onCheckedChange={setOn}>
        <SwitchPrimitive.Thumb className="thumb" />
      </SwitchPrimitive.Root>
      <SwitchPrimitive.Root aria-label="Bluetooth" defaultChecked disabled={false} />
      <span>{on ? 'on' : 'off'}</span>
    </div>
  );
}
`;

test('radix (Vue): a namespace import becomes reka-ui parts, controlled and uncontrolled props renamed, the callback an event', async () => {
  const { result, code } = vueOf(await compileOne(SWITCH_NAMESPACE));
  assertClean(result);
  assert.match(code, /import \{ SwitchRoot, SwitchThumb \} from 'reka-ui';/);
  assert.doesNotMatch(code, /radix/i);
  assert.match(code, /<SwitchRoot\s[^>]*:model-value="on"/);
  assert.match(code, /@update:model-value="setOn"/);
  assert.match(code, /class="switch"/);
  assert.match(code, /data-slot="switch"/);
  assert.match(code, /aria-label="Wi-Fi"/);
  assert.match(code, /:default-value="true"/);
  assert.match(code, /:disabled="false"/);
  assert.match(code, /<SwitchThumb class="thumb" \/>/);
});

test('radix (Vue): the unified radix-ui import and named part imports convert the same way', async () => {
  const unified = await compileOne(`import * as React from 'react';
import { Tabs as TabsPrimitive } from 'radix-ui';
export function Demo() {
  return (
    <TabsPrimitive.Root defaultValue="a">
      <TabsPrimitive.List aria-label="Sections">
        <TabsPrimitive.Trigger value="a">A</TabsPrimitive.Trigger>
        <TabsPrimitive.Trigger value="b">B</TabsPrimitive.Trigger>
      </TabsPrimitive.List>
      <TabsPrimitive.Content value="a">First</TabsPrimitive.Content>
      <TabsPrimitive.Content value="b">Second</TabsPrimitive.Content>
    </TabsPrimitive.Root>
  );
}
`);
  const a = vueOf(unified);
  assertClean(a.result);
  assert.deepEqual(rekaImports(a.code), ['TabsContent', 'TabsList', 'TabsRoot', 'TabsTrigger']);
  assert.match(a.code, /<TabsRoot default-value="a">/);
  // Radix focuses a pressed tab itself; reka-ui does not, so the output does
  assert.match(a.code, /@mousedown\.left="focusOnPress"/);
  const named = await compileOne(`import * as React from 'react';
import { Root, Trigger, Portal, Overlay, Content, Title, DialogClose } from '@radix-ui/react-dialog';
export function Demo() {
  const [open, setOpen] = React.useState(false);
  return (
    <Root open={open} onOpenChange={setOpen}>
      <Trigger asChild><button type="button">Open</button></Trigger>
      <Portal>
        <Overlay className="overlay" />
        <Content className="content" onEscapeKeyDown={() => setOpen(false)}>
          <Title>Hello</Title>
          <DialogClose>Close</DialogClose>
        </Content>
      </Portal>
    </Root>
  );
}
`);
  const b = vueOf(named);
  assertClean(b.result);
  assert.deepEqual(rekaImports(b.code), ['DialogClose', 'DialogContent', 'DialogOverlay', 'DialogPortal', 'DialogRoot', 'DialogTitle', 'DialogTrigger']);
  assert.match(b.code, /<DialogRoot :open="open" @update:open="setOpen">/);
  assert.match(b.code, /<DialogTrigger :as-child="true">/);
  assert.match(b.code, /@escape-key-down="/);
  assert.doesNotMatch(b.code, /radix/i);
});

test("radix (Vue): a wrapper's rest props spread onto a part are renamed for reka-ui and typed as its props", async () => {
  const { result, code } = vueOf(
    await compileOne(`import * as React from 'react';
import { Checkbox as CheckboxPrimitive } from 'radix-ui';
function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root data-slot="checkbox" className={className} {...props}>
      <CheckboxPrimitive.Indicator>✓</CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
export function Demo() {
  const [on, setOn] = React.useState<boolean | 'indeterminate'>(false);
  return <Checkbox aria-label="Terms" checked={on} onCheckedChange={setOn} />;
}
`),
  );
  assertClean(result);
  assert.match(code, /radixProps\(\s*attrs,\s*\{\s*checked: 'modelValue',\s*defaultChecked: 'defaultValue',\s*onCheckedChange: 'onUpdate:modelValue',?\s*\}\s*\) as CheckboxRootProps/);
  assert.match(code, /import type \{ CheckboxRootProps \} from 'reka-ui';/);
  assert.match(code, /function radixProps\(attrs: Record<string, unknown>, names: Record<string, string>\): Record<string, unknown>/);
});

test("radix (Vue): Radix's CSS variables in class names become reka-ui's", async () => {
  const { result, code } = vueOf(
    await compileOne(`import * as React from 'react';
import { Select as SelectPrimitive } from 'radix-ui';
export function Demo() {
  return (
    <SelectPrimitive.Root defaultValue="a">
      <SelectPrimitive.Trigger aria-label="Fruit"><SelectPrimitive.Value /></SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" className="max-h-(--radix-select-content-available-height)">
          <SelectPrimitive.Viewport className="min-w-[var(--radix-select-trigger-width)]">
            <SelectPrimitive.Item value="a"><SelectPrimitive.ItemText>Apple</SelectPrimitive.ItemText></SelectPrimitive.Item>
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
`),
  );
  assertClean(result);
  assert.match(code, /max-h-\(--reka-select-content-available-height\)/);
  assert.match(code, /min-w-\[var\(--reka-select-trigger-width\)\]/);
  assert.doesNotMatch(code, /--radix-/);
});

test('radix (Vue): Popover, Slider, Progress, Avatar, Separator and Label convert and pass the type check', async () => {
  const { result, code } = vueOf(
    await compileOne(`import * as React from 'react';
import { Popover, Slider, Progress, Avatar, Separator, Label } from 'radix-ui';
export function Demo() {
  const [volume, setVolume] = React.useState([40]);
  return (
    <div>
      <Popover.Root>
        <Popover.Trigger>Open</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side="bottom" sideOffset={4} align="start">Settings<Popover.Close>Close</Popover.Close></Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Label.Root htmlFor="volume">Volume</Label.Root>
      <Slider.Root id="volume" value={volume} onValueChange={setVolume} max={100} step={1}>
        <Slider.Track><Slider.Range /></Slider.Track>
        <Slider.Thumb aria-label="Volume" />
      </Slider.Root>
      <Separator.Root orientation="horizontal" decorative />
      <Progress.Root value={volume[0] ?? 0}><Progress.Indicator style={{ width: (volume[0] ?? 0) + '%' }} /></Progress.Root>
      <Avatar.Root><Avatar.Image src="/a.png" alt="A" /><Avatar.Fallback delayMs={300}>A</Avatar.Fallback></Avatar.Root>
    </div>
  );
}
`),
  );
  assertClean(result);
  for (const name of ['PopoverRoot', 'PopoverContent', 'SliderRoot', 'SliderThumb', 'ProgressRoot', 'AvatarImage', 'Separator', 'Label']) assert.match(code, new RegExp(`\\b${name}\\b`), name);
  assert.match(code, /<Label for="volume">/);
  assert.match(code, /:model-value="volume"/);
  // reka types the slider's payload number[] | undefined; Radix always passes the values, so only those reach setVolume
  assert.match(code, /@update:model-value="handleValueChange"/);
  assert.match(code, /function handleValueChange\(value: SliderRootEmits\['update:modelValue'\]\[0\]\) \{\s*if \(value !== undefined\) volume\.value = value;\s*\}/);
  assert.match(code, /import type \{ SliderRootEmits \} from 'reka-ui';/);
});

test('radix (Vue): a package, a part or a prop the map does not cover is refused at its line, never dropped', async () => {
  const pkg = vueOf(
    await compileOne(`import * as React from 'react';
import * as Toast from '@radix-ui/react-toast';
export function Demo() {
  return <Toast.Provider><Toast.Root>Saved</Toast.Root><Toast.Viewport /></Toast.Provider>;
}
`),
  );
  assert.ok(pkg.result.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error' && /toast/.test(d.message)), JSON.stringify(pkg.result.diagnostics));
  const part = vueOf(
    await compileOne(`import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
export function Demo() {
  return <DialogPrimitive.Root><DialogPrimitive.Trigger>Open</DialogPrimitive.Trigger><DialogPrimitive.Sheet /></DialogPrimitive.Root>;
}
`),
  );
  const partError = part.result.diagnostics.find((d) => d.code === 'react-library' && /DialogPrimitive\.Sheet/.test(d.message));
  assert.ok(partError && partError.severity === 'error', JSON.stringify(part.result.diagnostics));
  const prop = vueOf(
    await compileOne(`import * as React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
export function Demo() {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger>Open</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Content updatePositionStrategy="always">Body</PopoverPrimitive.Content>
    </PopoverPrimitive.Root>
  );
}
`),
  );
  const propError = prop.result.diagnostics.find((d) => d.code === 'radix-prop');
  assert.ok(propError && propError.severity === 'error' && /updatePositionStrategy/.test(propError.message) && typeof propError.line === 'number', JSON.stringify(prop.result.diagnostics));
});

test("radix: a part named Provider (Tooltip's) is a Radix part, not a React context provider", async () => {
  const source = `import * as React from 'react';
import { Tooltip as TooltipPrimitive } from 'radix-ui';
export function Demo() {
  return (
    <TooltipPrimitive.Provider delayDuration={0}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger>Hover me</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal><TooltipPrimitive.Content sideOffset={4}>Tip</TooltipPrimitive.Content></TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
`;
  const results = await compileOne(source, ['vue', 'angular']);
  const { result, code } = vueOf(results);
  assertClean(result);
  assert.match(code, /<TooltipProvider :delay-duration="0">/);
  const angular = results.get('angular');
  assert.ok(angular);
  assert.equal(angular.diagnostics.filter((d) => d.code === 'context').length, 0, JSON.stringify(angular.diagnostics));
  assert.ok(angular.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error'));
});

// (Angular maps Switch to @radix-ng/primitives since 3 Dec, wave 3: tests/unit/angular-radix-parts.test.ts; a package it
// does not map, Slider, is still refused)
test('radix: Angular converts the Switch through radix-ng, with its one stated difference, and still refuses an unmapped package', async () => {
  const results = await compileOne(SWITCH_NAMESPACE, ['angular']);
  const angular = results.get('angular');
  assert.ok(angular);
  assert.deepEqual(angular.diagnostics.filter((d) => d.severity === 'error'), [], JSON.stringify(angular.diagnostics));
  assert.ok(angular.diagnostics.some((d) => d.code === 'radix-behaviour' && d.severity === 'warning' && d.line !== undefined), JSON.stringify(angular.diagnostics));
  const slider = (await compileOne(SWITCH_NAMESPACE.replace(/react-switch/g, 'react-slider').replace(/SwitchPrimitive/g, 'SliderPrimitive'), ['angular'])).get('angular');
  assert.ok(slider);
  assert.ok(slider.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error'), JSON.stringify(slider.diagnostics));
  assert.equal(slider.status, 'unsupported');
});

test('radix (Vue): the parts whose reka-ui behaviour differs from Radix say so in the map, and no other part does', () => {
  const differs = Object.entries(VUE_RADIX).flatMap(([pkg, parts]) => Object.entries(parts).flatMap(([part, map]) => (map.differs ? [`${pkg} ${part}: ${map.differs}`] : [])));
  assert.equal(differs.length, 6, differs.join('\n'));
  assert.ok(differs.some((s) => /^toggle-group Root: reka-ui renders the group's items as toggle buttons with aria-pressed, where Radix renders a single group as a radiogroup/.test(s)), differs.join('\n'));
  assert.ok(differs.some((s) => /^dropdown-menu Content: when the menu is opened with Enter or Space, Radix moves focus to its first item, while reka-ui focuses the menu content itself; after an item is picked with the mouse, Radix's trigger shows its focus ring, while reka-ui's does not$/.test(s)), differs.join('\n'));
  assert.ok(differs.some((s) => /^select ItemIndicator: reka-ui's indicator says data-state="checked" on the chosen item, where Radix's indicator carries no data-state$/.test(s)), differs.join('\n'));
  assert.ok(differs.some((s) => /^popover Anchor: reka-ui builds the trigger anew once there is an anchor/.test(s)), differs.join('\n'));
  assert.ok(differs.some((s) => /^popover Content: reka-ui names the open popover by its trigger.*leaves the focus on the trigger/.test(s)), differs.join('\n'));
  assert.ok(differs.some((s) => /^tooltip Content: reka-ui puts data-state on a plain content div and role="tooltip" on a separate visually hidden copy/.test(s)), differs.join('\n'));
});
