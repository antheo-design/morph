import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { render, type Screen } from '../../src/native-check/render/index.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/**
 * The libraries pass, proved by running its output: shadcn/ui's own components (tests/fixtures/shadcn) are converted
 * under a small app, mounted in the render check, used as a person uses them, and unmounted. Expected values are what the
 * same app does in a browser.
 */
const FIXTURES = join(PACKAGE_ROOT, 'tests/fixtures/shadcn');
const SHADCN: Record<string, string> = Object.fromEntries([
  ...['ui', 'hooks'].flatMap((folder) => readdirSync(join(FIXTURES, folder)).map((name) => [`${folder}/${name}`, readFileSync(join(FIXTURES, folder, name), 'utf8')])),
  ['tsconfig.json', readFileSync(join(FIXTURES, 'tsconfig.json'), 'utf8')],
]);

async function converted(app: string, more: Record<string, string> = SHADCN): Promise<Awaited<ReturnType<typeof toNative>>> {
  return toNative({ 'App.tsx': app, ...more }, 'App.tsx', { webViews: false });
}

async function run(app: string): Promise<Screen> {
  const { files } = await converted(app);
  return render(files, { entry: 'App.tsx', component: 'App' });
}

const shows = (screen: Screen, text: string): boolean => screen.text().includes(text);

test('a dialog, a sheet and an alert dialog open from their trigger and close', needsKit, async () => {
  for (const [file, name, close] of [['dialog', 'Dialog', 'Done'], ['sheet', 'Sheet', 'Done'], ['alert-dialog', 'AlertDialog', 'Done']] as const) {
    const out = name === 'AlertDialog' ? 'Cancel' : 'Close';
    const screen = await run(`
import { useState } from 'react';
import { ${name}, ${name}Content, ${name}Title, ${name}Trigger, ${name}${out} } from './ui/${file}';
export function App() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <p>{open ? 'is open' : 'is shut'}</p>
      <${name} open={open} onOpenChange={setOpen}>
        <${name}Trigger>Show</${name}Trigger>
        <${name}Content>
          <${name}Title>Delete the file</${name}Title>
          <${name}${out}>${close}</${name}${out}>
        </${name}Content>
      </${name}>
    </div>
  );
}`);
    assert.ok(shows(screen, 'is shut') && !shows(screen, 'Delete the file'), `${file}: ${screen.text()}`);
    await screen.press('Show');
    assert.ok(shows(screen, 'is open') && shows(screen, 'Delete the file'), `${file}: ${screen.text()}`);
    await screen.press(close);
    assert.ok(shows(screen, 'is shut') && !shows(screen, 'Delete the file'), `${file}: ${screen.text()}`);
    await screen.unmount();
  }
});

test('a trigger given to a button of the project with asChild opens the popover', needsKit, async () => {
  const screen = await run(`
import { Button } from './ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
export function App() {
  return (
    <Popover>
      <PopoverTrigger asChild><Button variant="outline">Details</Button></PopoverTrigger>
      <PopoverContent>Made on Friday</PopoverContent>
    </Popover>
  );
}`);
  assert.ok(!shows(screen, 'Made on Friday'));
  await screen.press('Details');
  assert.ok(shows(screen, 'Made on Friday'), screen.text());
  await screen.back();
  assert.ok(!shows(screen, 'Made on Friday'), 'the back button closes it, as Escape does');
  await screen.unmount();
});

test('a dropdown item runs onSelect and closes the menu; a checkbox item turns', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu';
export function App() {
  const [picked, setPicked] = useState('nothing');
  const [wrap, setWrap] = useState(false);
  return (
    <div>
      <p>picked {picked}, wrap {wrap ? 'on' : 'off'}</p>
      <DropdownMenu>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setPicked('rename')}>Rename</DropdownMenuItem>
          <DropdownMenuCheckboxItem checked={wrap} onCheckedChange={setWrap} onSelect={(e) => e.preventDefault()}>Wrap lines</DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}`);
  await screen.press('Actions');
  await screen.press('Wrap lines');
  assert.ok(shows(screen, 'wrap on') && shows(screen, 'Rename'), `preventDefault keeps it open: ${screen.text()}`);
  await screen.press('Rename');
  assert.ok(shows(screen, 'picked rename') && !shows(screen, 'Wrap lines'), screen.text());
  await screen.unmount();
});

test('a select shows the text of the chosen item on its trigger', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
export function App() {
  const [fruit, setFruit] = useState('');
  return (
    <div>
      <p>value [{fruit}]</p>
      <Select value={fruit} onValueChange={setFruit}>
        <SelectTrigger><SelectValue placeholder="Pick a fruit" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Apple</SelectItem>
          <SelectItem value="p">Pear</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}`);
  assert.ok(shows(screen, 'Pick a fruit'), screen.text());
  await screen.press('Pick a fruit');
  await screen.press('Pear');
  assert.ok(shows(screen, 'value [p]') && shows(screen, 'Pear') && !shows(screen, 'Pick a fruit') && !shows(screen, 'Apple'), screen.text());
  await screen.unmount();
});

test('tabs, an accordion and a collapsible show what is chosen', needsKit, async () => {
  const screen = await run(`
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
export function App() {
  return (
    <div>
      <Tabs defaultValue="one">
        <TabsList><TabsTrigger value="one">First</TabsTrigger><TabsTrigger value="two">Second</TabsTrigger></TabsList>
        <TabsContent value="one">alpha</TabsContent>
        <TabsContent value="two">beta</TabsContent>
      </Tabs>
      <Accordion type="single" collapsible>
        <AccordionItem value="a"><AccordionTrigger>Shipping</AccordionTrigger><AccordionContent>Two days</AccordionContent></AccordionItem>
      </Accordion>
      <Collapsible><CollapsibleTrigger>More</CollapsibleTrigger><CollapsibleContent>hidden words</CollapsibleContent></Collapsible>
    </div>
  );
}`);
  assert.ok(shows(screen, 'alpha') && !shows(screen, 'beta') && !shows(screen, 'Two days') && !shows(screen, 'hidden words'), screen.text());
  await screen.press('Second');
  await screen.press('Shipping');
  await screen.press('More');
  assert.ok(shows(screen, 'beta') && !shows(screen, 'alpha') && shows(screen, 'Two days') && shows(screen, 'hidden words'), screen.text());
  await screen.press('Shipping');
  assert.ok(!shows(screen, 'Two days'), 'a collapsible accordion closes its open item');
  await screen.unmount();
});

test('checkbox, switch, radio group and toggles keep their state and say it, styled by data-state', needsKit, async () => {
  const screen = await run(`
import { Checkbox } from './ui/checkbox';
import { Label } from './ui/label';
import { RadioGroup, RadioGroupItem } from './ui/radio-group';
import * as Switch from '@radix-ui/react-switch';
import { Toggle } from './ui/toggle';
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group';
export function App() {
  return (
    <div>
      <Checkbox id="terms" aria-label="Agree" />
      <Label htmlFor="terms">Accept the terms</Label>
      <Switch.Root aria-label="Wi-Fi" className="data-[state=unchecked]:bg-gray-200 data-[state=checked]:bg-blue-500"><Switch.Thumb className="w-4 data-[state=checked]:w-6" /></Switch.Root>
      <RadioGroup defaultValue="s"><RadioGroupItem value="s" aria-label="Small" /><RadioGroupItem value="l" aria-label="Large" /></RadioGroup>
      <Toggle aria-label="Bold">B</Toggle>
      <ToggleGroup type="single"><ToggleGroupItem value="l" aria-label="Left">L</ToggleGroupItem></ToggleGroup>
    </div>
  );
}`);
  const states = (label: string): unknown => screen.find(label)?.states;
  const style = (label: string): string => JSON.stringify(screen.find(label)?.style);
  const off = style('Wi-Fi');
  await screen.press('Accept the terms');
  await screen.press('Wi-Fi');
  await screen.press('Large');
  await screen.press('Bold');
  await screen.press('Left');
  assert.deepEqual([states("Agree"), states("Wi-Fi"), states("Small"), states("Large")].map((s) => (s as { checked?: boolean }).checked), [true, true, false, true]);
  const on = (label: string): unknown => Object.values(states(label) ?? {}).includes(true);
  assert.deepEqual([on('Bold'), on('Left')], [true, true], screen.print());
  await screen.press('Bold');
  await screen.press('Left');
  assert.deepEqual([on('Bold'), on('Left')], [false, false], screen.print());
  assert.notEqual(style('Wi-Fi'), off, 'data-[state=checked]:bg-blue-500 changes the track');
  await screen.unmount();
});

test('a slider is moved by a finger and by the actions of a screen reader, and says where it is', needsKit, async () => {
  const { files } = await converted(`
import { useState } from 'react';
import { Slider } from './ui/slider';
export function App() {
  const [volume, setVolume] = useState([40]);
  return <div><p>volume {volume[0]}</p><Slider aria-label="Volume" value={volume} onValueChange={setVolume} step={10} /></div>;
}`);
  const screen = await render(files, { entry: 'App.tsx', component: 'App', layout: (view) => (view.role === 'slider' ? { width: 200, height: 20 } : null) });
  await screen.fire('Volume', 'onAccessibilityAction', { actionName: 'increment' });
  assert.ok(shows(screen, 'volume 50'), screen.text());
  // from the middle of 200 points, 60 to the right: 80 of 100
  await screen.pan('Volume', { dx: 60, at: { x: 100, y: 10 } });
  assert.ok(shows(screen, 'volume 80'), screen.text());
  await screen.unmount();
});

test('a context menu opens with a long press, a menubar menu with a press', needsKit, async () => {
  const screen = await run(`
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from './ui/context-menu';
import { Menubar, MenubarContent, MenubarItem, MenubarMenu, MenubarTrigger } from './ui/menubar';
export function App() {
  return (
    <div>
      <ContextMenu><ContextMenuTrigger>Hold me</ContextMenuTrigger><ContextMenuContent><ContextMenuItem>Paste</ContextMenuItem></ContextMenuContent></ContextMenu>
      <Menubar><MenubarMenu><MenubarTrigger>File</MenubarTrigger><MenubarContent><MenubarItem>New window</MenubarItem></MenubarContent></MenubarMenu></Menubar>
    </div>
  );
}`);
  await screen.longPress('Hold me');
  assert.ok(shows(screen, 'Paste'), screen.text());
  await screen.press('Paste');
  await screen.press('File');
  assert.ok(shows(screen, 'New window') && !shows(screen, 'Paste'), screen.text());
  await screen.press('New window');
  assert.ok(!shows(screen, 'New window'), screen.text());
  await screen.unmount();
});

test('icons of Lucide come from lucide-react-native, those of any other package are drawn as they are, and a library with no native form is named where it is used', needsKit, async () => {
  const { files, diagnostics, text } = await converted(`
import { Star } from 'lucide-react';
import { Cross2Icon } from '@radix-ui/react-icons';
import { Chart } from 'fancy-web-charts';
import { LineChart } from 'recharts';
export function App() {
  return <div><Star size={16} /><Cross2Icon /><Chart /><LineChart><span>kept inside</span></LineChart></div>;
}`, {});
  const code = text('App.tsx');
  assert.match(code, /from 'lucide-react-native'/);
  assert.doesNotMatch(code, /from 'lucide-react'|from 'recharts'/);
  assert.match(code, /import \{ Cross2Icon as Cross2IconWeb \} from '@radix-ui\/react-icons'/);
  assert.match(code, /const Cross2Icon = iconOf\(Cross2IconWeb\)/);
  const said = diagnostics.filter((d) => d.code === 'native-library').map((d) => `${d.severity} ${d.line} ${/"([^"]+)"/.exec(d.message)?.[1]}`);
  assert.ok(said.includes('error 7 recharts'), said.join('; '));
  assert.ok(said.includes('warning 4 fancy-web-charts'), said.join('; '));
  // the unknown package stays for the person to see; the rest renders
  const screen = await render(files, { entry: 'App.tsx', component: 'App', modules: { 'fancy-web-charts': () => ({ Chart: () => null }), '@radix-ui/react-icons': () => ({ Cross2Icon: () => null }) } });
  assert.ok(shows(screen, 'kept inside'), screen.text());
});

test('a command list filters by what is typed, says when nothing matches and runs onSelect', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command';
export function App() {
  const [ran, setRan] = useState('none');
  return (
    <div>
      <p>ran {ran}</p>
      <Command>
        <CommandInput placeholder="Search actions" />
        <CommandList>
          <CommandEmpty>No results</CommandEmpty>
          <CommandGroup heading="Files">
            <CommandItem onSelect={(value) => setRan(value)}>Open file</CommandItem>
            <CommandItem onSelect={(value) => setRan(value)}>Close window</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </div>
  );
}`);
  assert.ok(shows(screen, 'Open file') && shows(screen, 'Close window') && !shows(screen, 'No results'), screen.text());
  await screen.type('Search actions', 'open');
  assert.ok(shows(screen, 'Open file') && !shows(screen, 'Close window'), screen.text());
  await screen.press('Open file');
  assert.ok(shows(screen, 'ran Open file'), screen.text());
  await screen.type('Search actions', 'zzz');
  assert.ok(shows(screen, 'No results') && !shows(screen, 'Files'), screen.text());
  await screen.unmount();
});

test('a drawer opens and closes; a calendar selects the day that is pressed and turns its month', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Calendar } from './ui/calendar';
import { Drawer, DrawerClose, DrawerContent, DrawerTrigger } from './ui/drawer';
export function App() {
  const [date, setDate] = useState<Date | undefined>(undefined);
  return (
    <div>
      <p>day {date ? date.getDate() : 0}</p>
      <Calendar mode="single" selected={date} onSelect={setDate} disabled={(d: Date) => d.getDate() === 13} />
      <Drawer><DrawerTrigger>Open drawer</DrawerTrigger><DrawerContent>inside the drawer<DrawerClose>Shut</DrawerClose></DrawerContent></Drawer>
    </div>
  );
}`);
  // the render check's clock stands on 1 January 2026
  assert.ok(shows(screen, 'January 2026'), screen.text());
  await screen.press('14 January 2026');
  assert.ok(shows(screen, 'day 14'), screen.text());
  await screen.press('14 January 2026');
  assert.ok(shows(screen, 'day 0'), 'a second press takes it back, as in a browser');
  assert.equal((screen.find('13 January 2026')?.states as { disabled?: boolean }).disabled, true);
  await screen.press('Next month');
  assert.ok(shows(screen, 'February 2026'), screen.text());
  await screen.press('Open drawer');
  assert.ok(shows(screen, 'inside the drawer'));
  await screen.press('Shut');
  assert.ok(shows(screen, 'inside the drawer'), 'it slides out first, as vaul does');
  await screen.advance(600);
  assert.ok(!shows(screen, 'inside the drawer'), screen.text());
  await screen.unmount();
});
