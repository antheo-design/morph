/**
 * Radix primitives → bits-ui for Svelte 5 (src/targets/svelte/radix): both import forms, parts renamed, controlled and
 * uncontrolled state, callbacks by bits-ui's names, `asChild` as the `child` snippet, shadcn's wrappers (rest props
 * spread onto a part), the synthesised Checkbox indicator, and the honest boundary: an unmapped package, part or prop
 * refused with a located error, a behaviour bits-ui does not share said. Each clean case passes Svelte's compiler and
 * the strict type check (bits-ui resolved from morph's node_modules).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compile } from '../../src/index.js';
import { BITS_GATED, BITS_PACKAGES, BITS_REFUSED, SVELTE_PACKAGES, svelteRadix } from '../../src/targets/svelte/radix/index.js';
import type { Diagnostic, EmittedFile, TargetResult } from '../../src/types.js';
import { assertAllCompile, PACKAGE_ROOT } from '../helpers.js';

/** Compiles `files['App.tsx']` to Svelte in a throwaway project inside the package (so `bits-ui` resolves). */
async function svelte(files: Record<string, string>, typecheck = true): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.radix-svelte-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "moduleResolution": "bundler", "module": "esnext" } }\n');
    for (const [name, code] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), code);
    }
    const r = await compile(join(dir, 'App.tsx'), { targets: ['svelte'], typecheck });
    const out = r.targets.find((x) => x.target === 'svelte');
    assert.ok(out, 'svelte was compiled');
    return out;
  } finally {
    // Windows can hold a just-read file for a moment (an indexer, a scanner): retry before failing the test on cleanup
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const loud = (r: TargetResult): Diagnostic[] => r.diagnostics.filter((d) => d.severity !== 'info');
const file = (r: TargetResult, name: string): EmittedFile => {
  const f = r.files.find((x) => x.path.endsWith(name));
  assert.ok(f, `${name} was emitted (${r.files.map((x) => x.path).join(', ')})`);
  return f;
};
const clean = (r: TargetResult): void => {
  assert.deepEqual(loud(r).map((d) => `${d.code}: ${d.message}`), [], 'no warning or error');
  assertAllCompile('svelte', r.files);
};

test('radix-svelte: a namespace import (@radix-ui/react-switch), controlled: a function binding, the import from bits-ui', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import * as SwitchPrimitive from '@radix-ui/react-switch';",
      'export default function App() {',
      '  const [on, setOn] = React.useState(false);',
      '  return (',
      '    <SwitchPrimitive.Root checked={on} onCheckedChange={setOn} className="sw" data-slot="switch" aria-label="Power">',
      '      <SwitchPrimitive.Thumb className="thumb" />',
      '    </SwitchPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  });
  clean(r);
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /import \{ Switch as SwitchPrimitive \} from 'bits-ui';/);
  assert.match(out, /<SwitchPrimitive\.Root[\s\S]*class="sw"[\s\S]*data-slot="switch"[\s\S]*aria-label="Power"/);
  // controlled stays controlled: bits-ui reads `on` and writes through React's setter
  assert.match(out, /bind:checked=\{\(\) => on, /);
  assert.doesNotMatch(out, /onCheckedChange=/);
  assert.doesNotMatch(out, /@radix-ui/);
});

test('radix-svelte: the unified import (radix-ui), uncontrolled: the default is bits-ui value, given once', async () => {
  const r = await svelte({
    'App.tsx': [
      "import { Tabs as TabsPrimitive } from 'radix-ui';",
      'export default function App({ onTab }: { onTab?: (v: string) => void }) {',
      '  return (',
      '    <TabsPrimitive.Root defaultValue="a" onValueChange={onTab} activationMode="manual">',
      '      <TabsPrimitive.List aria-label="Sections">',
      '        <TabsPrimitive.Trigger value="a">A</TabsPrimitive.Trigger>',
      '        <TabsPrimitive.Trigger value="b" disabled>B</TabsPrimitive.Trigger>',
      '      </TabsPrimitive.List>',
      '      <TabsPrimitive.Content value="a" forceMount>One</TabsPrimitive.Content>',
      '      <TabsPrimitive.Content value="b">Two</TabsPrimitive.Content>',
      '    </TabsPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  });
  clean(r);
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /import \{ Tabs as TabsPrimitive \} from 'bits-ui';/);
  assert.match(out, /<TabsPrimitive\.Root[^>]*value="a"/);
  assert.doesNotMatch(out, /bind:value/);
  assert.match(out, /onValueChange=\{onTab\}/);
  assert.match(out, /activationMode="manual"/);
  // forceMount on a panel: bits-ui keeps every panel mounted, as forceMount asks (said as info)
  assert.doesNotMatch(out, /forceMount/);
  assert.ok(r.diagnostics.some((d) => d.code === 'radix-prop' && d.severity === 'info' && /forceMount/.test(d.message)));
});

test('radix-svelte: named part imports take bits-ui namespace, renamed when the file has that name', async () => {
  const r = await svelte({
    'App.tsx': [
      "import { Root, List, Trigger, Content } from '@radix-ui/react-tabs';",
      'export function Tabs() {',
      '  return (',
      '    <Root defaultValue="a">',
      '      <List><Trigger value="a">A</Trigger></List>',
      '      <Content value="a">One</Content>',
      '    </Root>',
      '  );',
      '}',
      'export default function App() { return <Tabs />; }',
    ].join('\n'),
  });
  clean(r);
  const out = file(r, 'Tabs.svelte').contents;
  assert.match(out, /import \{ Tabs as BitsTabs \} from 'bits-ui';/);
  assert.match(out, /<BitsTabs\.Root value="a"/);
  assert.match(out, /<BitsTabs\.Trigger\s+value="a"/);
  // Radix focuses a pressed tab itself (pressFocus); bits-ui's does not, so the part is given that focus
  assert.match(out, /onmousedown=\{event => \{\s*if \(event\.button === 0 && !event\.ctrlKey && event\.currentTarget instanceof HTMLElement\) event\.currentTarget\.focus\(\);\s*\}\}/);
});

test('radix-svelte: callbacks take bits-ui names; asChild is the child snippet with bits-ui props spread first', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import * as DialogPrimitive from '@radix-ui/react-dialog';",
      'export default function App() {',
      '  const [open, setOpen] = React.useState(false);',
      '  return (',
      '    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>',
      '      <DialogPrimitive.Trigger asChild>',
      '        <button className="open" onClick={() => console.log("open")}>Open</button>',
      '      </DialogPrimitive.Trigger>',
      '      <DialogPrimitive.Portal>',
      '        <DialogPrimitive.Overlay className="overlay" />',
      '        <DialogPrimitive.Content onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>',
      '          <DialogPrimitive.Title>Hi</DialogPrimitive.Title>',
      '          <DialogPrimitive.Description>There</DialogPrimitive.Description>',
      '          <DialogPrimitive.Close>Close</DialogPrimitive.Close>',
      '        </DialogPrimitive.Content>',
      '      </DialogPrimitive.Portal>',
      '    </DialogPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  });
  // the one difference said, at each part bits-ui marks with the dialog's state (an element without expressions has no
  // line of its own: located at the import that names the package)
  assert.deepEqual(
    loud(r).map((d) => `${d.code} ${d.line}: ${d.message.split(':')[0]}`),
    ['radix-behaviour 2: <DialogPrimitive.Title> (Radix dialog Title)', 'radix-behaviour 2: <DialogPrimitive.Description> (Radix dialog Description)', 'radix-behaviour 2: <DialogPrimitive.Close> (Radix dialog Close)'],
  );
  assert.ok(loud(r).every((d) => d.severity === 'warning' && /bits-ui sets data-state="open" on this part while the dialog is open, where Radix sets no data-state on it/.test(d.message)));
  assertAllCompile('svelte', r.files);
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /import \{ Dialog as DialogPrimitive \} from 'bits-ui';/);
  assert.match(out, /bind:open=\{\(\) => open, /);
  assert.match(out, /onEscapeKeydown=\{/);
  assert.match(out, /onInteractOutside=\{/);
  assert.doesNotMatch(out, /onEscapeKeyDown|onPointerDownOutside|asChild/);
  assert.match(out, /\{#snippet child\(\{ props \}[^)]*\)\}\s*<button\s+\{\.\.\.props\}/);
  assert.match(out, /class=\{\[props\.class, 'open'\]\.filter\(Boolean\)\.join\(' '\)\}/);
});

test('radix-svelte: a wrapper spreading its rest onto a part keeps Radix state for its callers (shadcn)', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import { Switch as SwitchPrimitive } from 'radix-ui';",
      'function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {',
      '  return (',
      '    <SwitchPrimitive.Root data-slot="switch" className={className} {...props}>',
      '      <SwitchPrimitive.Thumb data-slot="switch-thumb" />',
      '    </SwitchPrimitive.Root>',
      '  );',
      '}',
      'export default function App() {',
      '  const [on, setOn] = React.useState(false);',
      '  return (',
      '    <div>',
      '      <Switch checked={on} onCheckedChange={setOn} aria-label="A" />',
      '      <Switch defaultChecked aria-label="B" />',
      '    </div>',
      '  );',
      '}',
    ].join('\n'),
  });
  clean(r);
  const wrapper = file(r, 'Switch.svelte').contents;
  // typed as bits-ui's part, with Radix's state props declared and taken out of the rest
  assert.match(wrapper, /type Props = SwitchPrimitive\.RootProps & \{/);
  assert.match(wrapper, /defaultChecked\?: SwitchPrimitive\.RootProps\['checked'\]/);
  assert.match(wrapper, /let \{[^}]*checked, defaultChecked, onCheckedChange, \.\.\.props \}: Props = \$props\(\);/);
  // with no default, bits-ui's own fallback (binding undefined to a prop with a fallback throws)
  assert.match(wrapper, /let checkedState = \$state\.raw\(defaultChecked \?\? false\);/);
  assert.match(wrapper, /bind:checked=\{\(\) => checked === undefined \? checkedState : checked, /);
  const app = file(r, 'App.svelte').contents;
  assert.match(app, /<Switch defaultChecked=\{true\} aria-label="B"/);
});

test('radix-svelte: Checkbox CheckedState and the synthesised Indicator', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import * as CheckboxPrimitive from '@radix-ui/react-checkbox';",
      'export default function App() {',
      "  const [value, setValue] = React.useState<boolean | 'indeterminate'>('indeterminate');",
      '  return (',
      '    <CheckboxPrimitive.Root checked={value} onCheckedChange={setValue} disabled={false} aria-label="All">',
      '      <CheckboxPrimitive.Indicator className="mark">✓</CheckboxPrimitive.Indicator>',
      '    </CheckboxPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  });
  clean(r);
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /bind:checked=\{\(\) => value === true, /);
  assert.match(out, /bind:indeterminate=\{\(\) => typeof value === 'string', \(\) => \{\}\}/);
  assert.match(out, /\{#snippet children\(\{ checked: checkedValue, indeterminate: indeterminateValue \}\)\}/);
  assert.match(out, /\{#if indeterminateValue \|\| checkedValue\}<span\s+data-disabled=\{false \? '' : undefined\}\s+data-state=\{indeterminateValue \? 'indeterminate' : checkedValue \? 'checked' : 'unchecked'\}\s+class="mark"\s+style="pointer-events: none"/);
});

test('radix-svelte: Accordion: Radix custom properties aliased; a single accordion without collapsible is said', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as AccordionPrimitive from '@radix-ui/react-accordion';",
      'export default function App() {',
      '  return (',
      '    <AccordionPrimitive.Root type="single" defaultValue="a">',
      '      <AccordionPrimitive.Item value="a">',
      '        <AccordionPrimitive.Header><AccordionPrimitive.Trigger>A</AccordionPrimitive.Trigger></AccordionPrimitive.Header>',
      '        <AccordionPrimitive.Content className="data-[state=closed]:animate-accordion-up">One</AccordionPrimitive.Content>',
      '      </AccordionPrimitive.Item>',
      '    </AccordionPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  });
  const said = loud(r);
  assert.deepEqual(said.map((d) => `${d.code} ${d.severity}`), ['radix-behaviour warning', 'radix-behaviour warning']);
  const collapsible = said.find((d) => /collapsible/.test(d.message));
  // an element whose attributes hold no expression is located at the import of its package, as ir/radix locates
  assert.equal(collapsible?.line, 1);
  assert.ok(said.some((d) => /Content.*role="region"/.test(d.message)), 'the content region difference is said');
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /style="--radix-accordion-content-height: var\(--bits-accordion-content-height\); --radix-accordion-content-width: var\(--bits-accordion-content-width\)"/);
  assert.match(out, /<AccordionPrimitive\.Root type="single" value="a"/);
});

test('radix-svelte: Popover, Tooltip parts, Progress, Avatar, Separator, Label and DropdownMenu convert under the strict type check', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import { Popover, Tooltip, Progress, Avatar, Separator, Label, DropdownMenu } from 'radix-ui';",
      'export default function App() {',
      '  const [open, setOpen] = React.useState(false);',
      '  const [value, setValue] = React.useState("a");',
      '  return (',
      '    <div>',
      '      <Popover.Root open={open} onOpenChange={setOpen}>',
      '        <Popover.Trigger className="t">Open</Popover.Trigger>',
      '        <Popover.Portal>',
      '          <Popover.Content side="bottom" sideOffset={4} align="start" className="origin-(--radix-popover-content-transform-origin)">',
      '            Hi<Popover.Close>x</Popover.Close><Popover.Arrow />',
      '          </Popover.Content>',
      '        </Popover.Portal>',
      '      </Popover.Root>',
      '      <Tooltip.Root delayDuration={100}>',
      '        <Tooltip.Trigger>Hover</Tooltip.Trigger>',
      '        <Tooltip.Portal><Tooltip.Content sideOffset={4}>Tip<Tooltip.Arrow /></Tooltip.Content></Tooltip.Portal>',
      '      </Tooltip.Root>',
      '      <Progress.Root value={40} max={100} className="p" />',
      '      <Avatar.Root className="a"><Avatar.Image src="/a.png" alt="A" /><Avatar.Fallback>A</Avatar.Fallback></Avatar.Root>',
      '      <Separator.Root orientation="vertical" decorative />',
      '      <Label.Root htmlFor="x">Name</Label.Root>',
      '      <DropdownMenu.Root>',
      '        <DropdownMenu.Trigger>Menu</DropdownMenu.Trigger>',
      '        <DropdownMenu.Portal>',
      '          <DropdownMenu.Content align="end">',
      '            <DropdownMenu.Label className="l">Account</DropdownMenu.Label>',
      '            <DropdownMenu.Group><DropdownMenu.Item onSelect={() => setValue("b")}>B</DropdownMenu.Item></DropdownMenu.Group>',
      '            <DropdownMenu.Separator />',
      '            <DropdownMenu.RadioGroup value={value} onValueChange={setValue}><DropdownMenu.RadioItem value="a">A</DropdownMenu.RadioItem></DropdownMenu.RadioGroup>',
      '          </DropdownMenu.Content>',
      '        </DropdownMenu.Portal>',
      '      </DropdownMenu.Root>',
      '    </div>',
      '  );',
      '}',
    ].join('\n'),
  });
  // the tooltip's, the menu's and the progress bar's (given a number) differences bits-ui has are said, nothing else (the
  // arrow is Radix's own svg: see the Tooltip.Arrow test)
  const said = loud(r).map((d) => `${d.code} ${d.severity}: ${d.message}`);
  assert.equal(said.length, 4, said.join('\n'));
  assert.ok(said.some((s) => /^radix-data warning: <Progress\.Root>.*data-state="loaded"/.test(s)), said.join('\n'));
  assert.ok(said.some((s) => /^radix-behaviour warning: <Tooltip\.Root>.*instant-open/.test(s)), said.join('\n'));
  assert.ok(said.some((s) => /^radix-behaviour warning: <Tooltip\.Content>.*no role="tooltip"/.test(s)), said.join('\n'));
  assert.ok(said.some((s) => /^radix-behaviour warning: <DropdownMenu\.Content>.*no aria-labelledby pointing at its trigger/.test(s)), said.join('\n'));
  assertAllCompile('svelte', r.files);
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /import \{ Avatar, DropdownMenu, Label, Popover, Progress, Separator, Tooltip \} from 'bits-ui';/);
  // a React setter is the binding's setter as it is
  assert.match(out, /bind:open=\{\(\) => open, \(value: typeof open/);
  // Radix's popper custom property, by bits-ui's name (ir/radix rewrites the module's strings through cssVariable)
  assert.match(out, /origin-\(--bits-floating-transform-origin\)/);
  assert.match(out, /<div class="l">Account<\/div\s*>/);
  assert.match(out, /<DropdownMenu\.Item onSelect=\{/);
  // Radix's RadioGroup has no default: a given value stays the parent's
  assert.match(out, /<DropdownMenu\.RadioGroup\s+bind:value=\{\(\) => value, \(next: typeof value/);
  // React's DOM name reaches the label as the DOM's
  assert.match(out, /<Label\.Root for="x">/);
});

test("radix-svelte: Tooltip.Arrow is Radix's own svg, with the part's props, inside bits-ui's arrow span", async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as TooltipPrimitive from '@radix-ui/react-tooltip';",
      'export default function App() {',
      '  return (',
      '    <TooltipPrimitive.Provider delayDuration={200}>',
      '      <TooltipPrimitive.Root>',
      '        <TooltipPrimitive.Trigger>Hover</TooltipPrimitive.Trigger>',
      '        <TooltipPrimitive.Portal>',
      '          <TooltipPrimitive.Content sideOffset={4}>Tip<TooltipPrimitive.Arrow className="arrow" width={12} /></TooltipPrimitive.Content>',
      '        </TooltipPrimitive.Portal>',
      '      </TooltipPrimitive.Root>',
      '    </TooltipPrimitive.Provider>',
      '  );',
      '}',
    ].join('\n'),
  });
  // the Root's open-state difference is said (see the Tooltip test above); nothing about the arrow
  assert.deepEqual(loud(r).map((d) => `${d.code} ${d.message.split(':')[0]}`), ['radix-behaviour <TooltipPrimitive.Root> (Radix tooltip Root)', 'radix-behaviour <TooltipPrimitive.Content> (Radix tooltip Content)']);
  assertAllCompile('svelte', r.files);
  const out = file(r, 'App.svelte').contents;
  assert.match(out, /<TooltipPrimitive\.Arrow\s*><svg\s+class="arrow"\s+width=\{12\}\s+height="5"\s+viewBox="0 0 30 10"\s+preserveAspectRatio="none"\s+style="display: block"\s*><polygon points="0,0 30,0 15,10"/);
});

test('radix-svelte: Select is refused, located, saying how bits-ui moves focus differently', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import * as SelectPrimitive from '@radix-ui/react-select';",
      'export default function App() {',
      "  const [fruit, setFruit] = React.useState('');",
      '  return (',
      '    <SelectPrimitive.Root value={fruit} onValueChange={setFruit}>',
      '      <SelectPrimitive.Trigger className="trigger" aria-label="Fruit">',
      '        <SelectPrimitive.Value placeholder="Pick one" />',
      '        <SelectPrimitive.Icon />',
      '        <SelectPrimitive.Icon asChild><svg className="chevron" /></SelectPrimitive.Icon>',
      '      </SelectPrimitive.Trigger>',
      '      <SelectPrimitive.Portal>',
      '        <SelectPrimitive.Content position="popper" sideOffset={4}>',
      '          <SelectPrimitive.Viewport>',
      '            <SelectPrimitive.Item value="apple" className="item" disabled={false}>',
      '              <SelectPrimitive.ItemIndicator className="tick">x</SelectPrimitive.ItemIndicator>',
      '              <SelectPrimitive.ItemText>Apple</SelectPrimitive.ItemText>',
      '            </SelectPrimitive.Item>',
      '            <SelectPrimitive.Separator className="sep" />',
      '          </SelectPrimitive.Viewport>',
      '        </SelectPrimitive.Content>',
      '      </SelectPrimitive.Portal>',
      '    </SelectPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  }, false);
  const errors = r.diagnostics.filter((d) => d.severity === 'error' && d.code === 'react-library');
  const said = errors.map((d) => `${d.line}: ${d.message}`).join('\n');
  // why, once, at the first element of the package: Radix's focus moves into the list, bits-ui's stays on the trigger
  const why = errors.filter((d) => d.message.includes(BITS_REFUSED.select ?? '(no reason)'));
  assert.equal(why.length, 1, said);
  assert.equal(why[0]?.line, 6, said);
  assert.match(why[0]?.message ?? '', /^<SelectPrimitive\.Root> \(Radix select\): Radix's Select moves focus into the open list.*aria-activedescendant.*Not converted\.$/);
  // every part is refused by claimRadix too, and nothing is printed from bits-ui
  assert.ok(errors.some((d) => /<SelectPrimitive\.Item> \(Radix select Item\)/.test(d.message) && d.line !== undefined), said);
  assert.notEqual(r.status, 'clean');
  assert.ok(r.files.every((f) => !/from 'bits-ui'/.test(f.contents)), 'no bits-ui import is written');
});

test('radix-svelte: svelteRadix claims every mapped package; the refused Select has no map; Slider, AlertDialog and Direction are morph\'s own cores', () => {
  assert.deepEqual(Object.keys(BITS_REFUSED), ['select']);
  for (const pkg of Object.keys(BITS_REFUSED)) {
    assert.equal(svelteRadix.packages.has(pkg), false, pkg);
    assert.equal(pkg in SVELTE_PACKAGES, false, pkg);
  }
  // (M3: the cores, tests/unit/headless-cores.test.ts)
  for (const pkg of ['slider', 'alert-dialog', 'direction', 'collapsible']) assert.ok(svelteRadix.packages.has(pkg), pkg);
  // a gated package (mapped, its browser proof not passed) keeps its map but is not claimed
  assert.deepEqual([...svelteRadix.packages].sort(), Object.keys(SVELTE_PACKAGES).filter((pkg) => !Object.hasOwn(BITS_GATED, pkg)).sort());
  assert.ok(Object.keys(BITS_PACKAGES).every((pkg) => pkg in SVELTE_PACKAGES));
});

test("radix-svelte: Slider converts through morph's own core (M3), never bits-ui's, whose keys differ", async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import { Slider } from 'radix-ui';",
      'export default function App() {',
      '  const [volume, setVolume] = React.useState([40]);',
      '  return (',
      '    <Slider.Root value={volume} onValueChange={setVolume} max={100} step={10}>',
      '      <Slider.Track><Slider.Range /></Slider.Track>',
      '      <Slider.Thumb aria-label="Volume" />',
      '    </Slider.Root>',
      '  );',
      '}',
    ].join('\n'),
  }, false);
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), []);
  const app = r.files.find((f) => f.path.endsWith('App.svelte'))?.contents ?? '';
  assert.match(app, /import \{ Slider \} from '\.\/radix-cores';/);
  assert.ok(r.files.some((f) => f.path === 'radix-cores/slider/Thumb.svelte'), 'the core is written');
  assert.ok(r.files.every((f) => !/from 'bits-ui'/.test(f.contents)), 'no bits-ui import is written');
});

test("radix-svelte: Progress keeps Radix's null value; the Indicator is Radix's div, from the Root's props (shadcn)", async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import { Progress as ProgressPrimitive } from 'radix-ui';",
      'function Progress({ className, value, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root>) {',
      '  return (',
      '    <ProgressPrimitive.Root className={className} {...props}>',
      '      <ProgressPrimitive.Indicator className="bar" style={{ transform: `translateX(-${100 - (value || 0)}%)` }} />',
      '    </ProgressPrimitive.Root>',
      '  );',
      '}',
      'export default function App() {',
      '  const [done, setDone] = React.useState(20);',
      '  return <div><Progress value={done} max={200} /><button onClick={() => setDone(done + 10)}>More</button></div>;',
      '}',
    ].join('\n'),
  });
  // the Root is never given a value (the wrapper keeps it): indeterminate in both, nothing differs, nothing is said
  clean(r);
  const out = file(r, 'AppProgress.svelte').contents;
  assert.match(out, /value\?: ProgressPrimitive\.RootProps\['value'\];/);
  // Radix's null, after the rest so it wins (the rest holds no value: the wrapper takes it)
  assert.match(out, /\{\.\.\.props\}\s+value=\{null\}/);
  // Radix's Indicator: data-state and data-max from the Root's props, data-value left out while the value is null
  assert.match(out, /<div\s+data-max=\{props\.max \?\? 100\}\s+data-state="indeterminate"\s+class="bar"\s+style:transform=/);
  assert.doesNotMatch(out, /data-value/);
});

test('radix-svelte: a Progress given a value: Radix\'s null default, the Indicator reads it, the differences are said', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as React from 'react';",
      "import * as ProgressPrimitive from '@radix-ui/react-progress';",
      'export default function App() {',
      '  const [done, setDone] = React.useState<number | null>(null);',
      '  return (',
      '    <ProgressPrimitive.Root value={done} max={50} aria-label="Upload" onClick={() => setDone(10)}>',
      '      <ProgressPrimitive.Indicator className="bar" />',
      '    </ProgressPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  });
  const said = loud(r).map((d) => `${d.code} ${d.severity} ${d.line}: ${d.message}`);
  assert.equal(said.length, 1, said.join('\n'));
  assert.match(said[0] ?? '', /^radix-data warning 6: <ProgressPrimitive\.Root> \(Radix progress Root\): given a number, bits-ui's Progress\.Root says data-state="loaded".*no aria-valuetext/);
  assertAllCompile('svelte', r.files);
  const out = file(r, 'App.svelte').contents;
  // the Root's value after its other attributes, with Radix's default; the Indicator's attributes as Radix sets them
  assert.match(out, /<ProgressPrimitive\.Root max=\{50\} aria-label="Upload" onclick=\{[^}]*\} value=\{done \?\? null\}/);
  assert.match(out, /data-max=\{50\}\s+data-value=\{done \?\? undefined\}\s+data-state=\{done == null \? 'indeterminate' : done === 50 \? 'complete' : 'loading'\}\s+class="bar"/);
});

test('radix-svelte: an unmapped Radix package is refused, located', async () => {
  const r = await svelte({
    'App.tsx': ["import * as Toast from '@radix-ui/react-toast';", 'export default function App() {', '  return <Toast.Provider><Toast.Root>Hi</Toast.Root></Toast.Provider>;', '}'].join('\n'),
  }, false);
  const errors = r.diagnostics.filter((d) => d.severity === 'error' && d.code === 'react-library');
  // located at the import that names the package (ir/radix: an element without expressions has no line of its own)
  assert.ok(errors.some((d) => /toast/.test(d.message) && d.line === 1), errors.map((d) => `${d.line}: ${d.message}`).join('\n'));
});

test('radix-svelte: a part bits-ui has no counterpart of is refused, located', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as PopoverPrimitive from '@radix-ui/react-popover';",
      'export default function App() {',
      '  return (',
      '    <PopoverPrimitive.Root>',
      '      <PopoverPrimitive.Anchor className="anchor" />',
      '      <PopoverPrimitive.Trigger>Open</PopoverPrimitive.Trigger>',
      '    </PopoverPrimitive.Root>',
      '  );',
      '}',
    ].join('\n'),
  }, false);
  const errors = r.diagnostics.filter((d) => d.severity === 'error' && d.code === 'react-library');
  // located at the import (ir/radix: the Anchor has no expression to take a line from)
  assert.ok(errors.some((d) => /Anchor/.test(d.message) && d.line === 1), errors.map((d) => `${d.line}: ${d.message}`).join('\n'));
});

test('radix-svelte: a prop the map does not cover is refused, not dropped', async () => {
  const r = await svelte({
    'App.tsx': [
      "import * as DialogPrimitive from '@radix-ui/react-dialog';",
      "import * as TabsPrimitive from '@radix-ui/react-tabs';",
      'export default function App() {',
      '  return (',
      '    <div>',
      '      <DialogPrimitive.Root modal={false}><DialogPrimitive.Trigger>Open</DialogPrimitive.Trigger></DialogPrimitive.Root>',
      '      <TabsPrimitive.Root defaultValue="a"><TabsPrimitive.List loop={false}><TabsPrimitive.Trigger value="a">A</TabsPrimitive.Trigger></TabsPrimitive.List></TabsPrimitive.Root>',
      '    </div>',
      '  );',
      '}',
    ].join('\n'),
  }, false);
  const errors = r.diagnostics.filter((d) => d.severity === 'error' && d.code === 'radix-prop');
  assert.ok(errors.some((d) => /"modal"/.test(d.message) && d.line === 6), errors.map((d) => `${d.line}: ${d.message}`).join('\n'));
  assert.ok(errors.some((d) => /"loop"/.test(d.message) && d.line === 7), errors.map((d) => `${d.line}: ${d.message}`).join('\n'));
});
