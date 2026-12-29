import assert from 'node:assert/strict';
import { test } from 'node:test';
import { takesOf } from '../../src/targets/native/libraries/takes.js';
import { needsKit } from '../native.js';
import { run, said, SHADCN, wordStyle } from './library-app.js';

/**
 * The parts of a library and the component that owns them: a part does what its owner says now, and not what it said
 * before; what it is handed arrives; and a prop it does nothing with is told about.
 */
const android = { phone: { platform: 'android' as const } };

test('a button that is drawn as a link keeps the look of its words', needsKit, async () => {
  const screen = await run({
    ...SHADCN,
    'App.tsx': `
import Link from 'next/link';
import { Slot } from '@radix-ui/react-slot';
import { Button } from './ui/button';
export function App() {
  return (
    <div>
      <Button variant="destructive" asChild><Link href="/login">Log in</Link></Button>
      <Button variant="destructive">Sign up</Button>
      <Slot className="text-lg text-red-500"><Link href="/x">Slotted</Link></Slot>
    </div>
  );
}`,
  });
  const look = (words: string): unknown[] => ['color', 'fontSize', 'fontWeight'].map((name) => wordStyle(screen, words)[name]);
  assert.deepEqual(look('Sign up'), ['#ffffff', 14, '500']);
  assert.deepEqual(look('Log in'), look('Sign up'));
  assert.deepEqual(look('Slotted').slice(0, 2), ['#fb2c36', 18]);
  await screen.unmount();
});

test('what stands in a Slottable is drawn and pressed the same with asChild and without', needsKit, async () => {
  for (const beside of ['', '<span>1</span>']) {
    const screen = await run(`
import { Slot, Slottable } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import * as React from 'react';
const look = cva('px-3 text-white', { variants: { tone: { plain: 'bg-black', loud: 'bg-red-500 text-lg' } }, defaultVariants: { tone: 'plain' } });
const Button = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean; tone?: 'plain' | 'loud' }>(
  ({ asChild, tone, className, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return <Comp ref={ref} className={look({ tone, className })} {...props}>${beside}<Slottable>{children}</Slottable></Comp>;
  },
);
export function App() {
  return (
    <div>
      <Button tone="loud" onClick={() => console.log('plain pressed')}>Alone</Button>
      <Button tone="loud" asChild onClick={() => console.log('child pressed')}><a href="#more">Inside</a></Button>
    </div>
  );
}`);
    for (const words of ['Alone', 'Inside']) assert.deepEqual(['color', 'fontSize'].map((name) => wordStyle(screen, words)[name]), ['#ffffff', 18], `${words} beside "${beside}"`);
    // what stands beside the Slottable is there in both
    assert.equal(screen.print().match(/^ *"1"$/gm)?.length ?? 0, beside ? 2 : 0);
    await screen.press(beside ? '1 Alone' : 'Alone');
    await screen.press(beside ? '1Inside' : 'Inside');
    assert.deepEqual(screen.log.map((line) => line.text).filter((text) => text.endsWith('pressed')), ['plain pressed', 'child pressed']);
    await screen.unmount();
  }
});

test('a line that is as thick as its direction says is drawn, and nothing says it is not', needsKit, async () => {
  const screen = await run({
    ...SHADCN,
    'App.tsx': `
import { Separator } from './ui/separator';
export function App() {
  return <div><Separator decorative={false} aria-label="Across" className="bg-red-500" /><Separator decorative={false} aria-label="Down" orientation="vertical" className="bg-red-500" /></div>;
}`,
  });
  const size = (name: string): unknown[] => ['width', 'height', 'backgroundColor'].map((property) => screen.find(name)?.style[property]);
  assert.deepEqual(size('Across'), ['100%', 1, '#fb2c36']);
  assert.deepEqual(size('Down'), [1, '100%', '#fb2c36']);
  assert.deepEqual(screen.said.filter((message) => message.includes('cannot be told')), []);
  await screen.unmount();
});

test('an owner that says no is asked again with every press', needsKit, async () => {
  const app = (inside: string): string => `
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
export function App() { return <div>${inside}</div>; }`;
  const asked = async (inside: string, name: string, times: number): Promise<string[]> => {
    const screen = await run(app(inside));
    for (let i = 0; i < times; i++) await screen.press(name);
    await screen.unmount();
    return screen.log.map((line) => line.text).filter((text) => text.startsWith('asks '));
  };
  const dialog = `<Dialog.Root open onOpenChange={(open) => console.log('asks ' + open)}><Dialog.Content><Dialog.Title>Saving</Dialog.Title><Dialog.Close>Close</Dialog.Close></Dialog.Content></Dialog.Root>`;
  assert.deepEqual(await asked(dialog, 'Close', 3), ['asks false', 'asks false', 'asks false']);
  assert.deepEqual(await asked(`<Switch.Root checked={false} onCheckedChange={(on) => console.log('asks ' + on)} aria-label="Wi-Fi" />`, 'Wi-Fi', 2), ['asks true', 'asks true']);
});

test('a style handed to a wrapper around a part arrives on the part', needsKit, async () => {
  const screen = await run({
    ...SHADCN,
    'App.tsx': `
import { Collapsible } from 'radix-ui';
import { ScrollArea } from './ui/scroll-area';
function Bar({ className, ...props }: React.ComponentProps<typeof Collapsible.Root>) {
  return <Collapsible.Root className={'p-2 ' + (className ?? '')} {...props} />;
}
export function App() {
  return <div><ScrollArea style={{ height: 200 }} data-testid="list"><p>row</p></ScrollArea><Bar style={{ marginTop: 12 }} data-testid="bar"><p>x</p></Bar></div>;
}`,
  });
  assert.equal(screen.get({ testID: 'list' }).style.height, 200);
  const { marginTop, padding } = screen.get({ testID: 'bar' }).style;
  assert.deepEqual([marginTop, padding], [12, 8]);
  await screen.unmount();
});

test('a picture, a search, a choice follow what their owner changes later', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import * as Avatar from '@radix-ui/react-avatar';
import * as Select from '@radix-ui/react-select';
import { Command } from 'cmdk';
export function App() {
  const [src, setSrc] = useState<string | undefined>('https://example.com/a.png');
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('b');
  return (
    <div>
      <Avatar.Root><Avatar.Image src={src} alt="Ada" data-testid="photo" /><Avatar.Fallback>JD</Avatar.Fallback></Avatar.Root>
      <Command><Command.Input aria-label="Search" value={search} onValueChange={setSearch} /><Command.List><Command.Item>Billing</Command.Item><Command.Item>Profile</Command.Item><Command.Item>Team</Command.Item></Command.List></Command>
      <Select.Root value={city} onValueChange={setCity}><Select.Trigger aria-label="City"><Select.Value /></Select.Trigger><Select.Portal><Select.Content><Select.Viewport><Select.Item value="b"><Select.ItemText>Berlin</Select.ItemText></Select.Item></Select.Viewport></Select.Content></Select.Portal></Select.Root>
      <button onClick={() => setSrc(undefined)}>No photo</button>
      <button onClick={() => setSrc('https://example.com/b.png')}>Other photo</button>
      <button onClick={() => setSearch('')}>Clear</button>
      <button onClick={() => setCity('x9')}>Elsewhere</button>
    </div>
  );
}`);
  assert.ok(screen.text().includes('JD'), 'the letters stand until the picture is there');
  await screen.fire({ type: 'Image' }, 'onLoad', { source: { uri: 'a', width: 1, height: 1 } });
  assert.ok(!screen.text().includes('JD'), screen.text());
  await screen.press('No photo');
  assert.ok(screen.text().includes('JD') && !screen.find({ type: 'Image' }), screen.print());
  await screen.press('Other photo');
  await screen.fire({ type: 'Image' }, 'onError', { error: 'gone' });
  assert.ok(screen.text().includes('JD'), screen.print());
  await screen.press('No photo');
  await screen.press('Other photo');
  assert.equal(screen.findAll({ type: 'Image' }).length, 1, 'a new address is tried, whatever became of the one before');

  await screen.type('Search', 'bil');
  assert.ok(screen.text().includes('Billing') && !screen.text().includes('Profile'), screen.text());
  await screen.press('Clear');
  assert.ok(['Billing', 'Profile', 'Team'].every((word) => screen.text().includes(word)), screen.text());

  await screen.press('City');
  await screen.press('Berlin');
  assert.ok(screen.get('City').text.includes('Berlin') || screen.text().includes('Berlin'), screen.print());
  await screen.press('Elsewhere');
  assert.ok(!screen.text().includes('Berlin'), 'no item has this value, so the web shows nothing');
  await screen.unmount();
});

test('a panel that comes back stands where it is written, and the line beside it moves the two around it', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
export function App() {
  const [side, setSide] = useState(true);
  const [sizes, setSizes] = useState<number[]>([]);
  return (
    <div>
      <button onClick={() => setSide(!side)}>Side bar</button>
      <PanelGroup direction="horizontal" onLayout={setSizes}>
        {side && <><Panel id="side" order={1} defaultSize={30} minSize={10}>Side</Panel><PanelResizeHandle data-testid="line" /></>}
        <Panel id="main" order={2} defaultSize={70} minSize={20}>Main</Panel>
      </PanelGroup>
      <p>sizes {sizes.map(Math.round).join('/')}</p>
    </div>
  );
}`, { layout: () => ({ width: 400 }) });
  await screen.press('Side bar');
  assert.ok(!screen.text().includes('Side\n') && screen.text().includes('Main'), screen.text());
  await screen.press('Side bar');
  await screen.pan({ role: 'separator' }, { dx: 40 });
  assert.ok(screen.text().includes('sizes 40/60'), screen.text());
  await screen.unmount();
});

test('a dialog and a drawer that are not to be left stay when back is pressed', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Drawer } from 'vaul';
export function App() {
  const [open, setOpen] = useState<'none' | 'dialog' | 'drawer'>('none');
  return (
    <div>
      <button onClick={() => setOpen('dialog')}>Ask</button>
      <button onClick={() => setOpen('drawer')}>Pay</button>
      <Dialog.Root open={open === 'dialog'} onOpenChange={(on) => !on && setOpen('none')}>
        <Dialog.Portal><Dialog.Overlay /><Dialog.Content onEscapeKeyDown={(e) => e.preventDefault()}><Dialog.Title>Name it first</Dialog.Title><Dialog.Close>Done</Dialog.Close></Dialog.Content></Dialog.Portal>
      </Dialog.Root>
      <Drawer.Root open={open === 'drawer'} onOpenChange={(on) => !on && setOpen('none')} dismissible={false}>
        <Drawer.Portal><Drawer.Overlay /><Drawer.Content><Drawer.Title>Payment in progress</Drawer.Title></Drawer.Content></Drawer.Portal>
      </Drawer.Root>
    </div>
  );
}`, android);
  await screen.press('Ask');
  await screen.back();
  assert.ok(screen.text().includes('Name it first'), screen.text());
  await screen.press('Done');
  await screen.press('Pay');
  await screen.back();
  assert.ok(screen.text().includes('Payment in progress') && !screen.text().includes('Name it first'), screen.text());
  await screen.unmount();
});

test('a theme that is given, and a menu that its owner opens, are what the owner says', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { ThemeProvider, useTheme } from 'next-themes';
import * as Nav from '@radix-ui/react-navigation-menu';
function Theme() { const { theme, resolvedTheme } = useTheme(); return <p>theme {theme} drawn {resolvedTheme}</p>; }
export function App() {
  const [menu, setMenu] = useState('');
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <Theme />
      <button onClick={() => setMenu('products')}>From outside</button>
      <Nav.Root value={menu} onValueChange={setMenu}><Nav.List><Nav.Item value="products"><Nav.Trigger>Products</Nav.Trigger><Nav.Content>All of them</Nav.Content></Nav.Item></Nav.List></Nav.Root>
    </ThemeProvider>
  );
}`);
  assert.ok(screen.text().includes('theme dark drawn dark') && !screen.text().includes('All of them'), screen.text());
  await screen.press('From outside');
  assert.ok(screen.text().includes('All of them'), screen.text());
  await screen.unmount();
});

test('a part hears the finger and the focus as any element does', needsKit, async () => {
  const screen = await run(`
import { Toggle } from 'radix-ui';
export function App() {
  return <div><Toggle.Root aria-label="Bold" onPointerDown={() => console.log('down')} onFocus={() => console.log('focus')}>B</Toggle.Root></div>;
}`);
  await screen.fire('Bold', 'onTouchStart', { touches: [], changedTouches: [], pageX: 1, pageY: 1 });
  await screen.fire('Bold', 'onFocus');
  assert.deepEqual(screen.log.map((line) => line.text), ['down', 'focus']);
  assert.deepEqual(screen.said, []);
  await screen.unmount();
});

test('two thumbs of a slider stay the steps apart they are told to', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import * as Slider from '@radix-ui/react-slider';
export function App() {
  const [range, setRange] = useState([20, 80]);
  return (
    <div>
      <p>from {range[0]} to {range[1]}</p>
      <Slider.Root value={range} onValueChange={setRange} step={5} minStepsBetweenThumbs={10} aria-label="Price"><Slider.Track><Slider.Range /></Slider.Track><Slider.Thumb /><Slider.Thumb /></Slider.Root>
    </div>
  );
}`, { layout: (view) => (view.role === 'slider' ? { width: 200, height: 20 } : null) });
  // from 20 over the whole of the slider: 30 is the last place that is 50 from the other thumb
  await screen.pan('Price', { dx: 100, at: { x: 40, y: 10 }, steps: 20 });
  assert.ok(screen.text().includes('from 30 to 80'), screen.text());
  await screen.unmount();
});

test('a calendar shows the months it is asked for and refuses a range that is too long', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { DayPicker, type DateRange } from 'react-day-picker';
export function App() {
  const [range, setRange] = useState<DateRange | undefined>();
  const day = (date?: Date) => (date ? String(date.getDate()) : '-');
  return <div><p>picked {day(range?.from)} to {day(range?.to)}</p><DayPicker mode="range" numberOfMonths={2} max={7} defaultMonth={new Date(2026, 2, 1)} selected={range} onSelect={setRange} footer="Seven days at most" /></div>;
}`);
  assert.ok(['March 2026', 'April 2026', 'Seven days at most'].every((words) => screen.text().includes(words)), screen.text());
  // the days of March stand before those of April
  const press = (day: string): Promise<boolean> => screen.press({ role: 'button', text: day, at: 0 });
  await press('10');
  await press('15');
  assert.ok(screen.text().includes('picked 10 to 15'), screen.text());
  await press('28');
  assert.ok(!screen.text().includes('picked 10 to 28'), screen.text());
  await screen.unmount();
});

test('every prop a part does nothing with is named, also through a wrapper of the project', needsKit, async () => {
  const messages = await said(`
import * as React from 'react';
import { Drawer } from 'vaul';
import { Toaster } from 'sonner';
import { DayPicker } from 'react-day-picker';
import { Panel, PanelGroup } from 'react-resizable-panels';
import * as Tabs from '@radix-ui/react-tabs';
function Sheet({ children, ...props }: React.ComponentProps<typeof Drawer.Root>) {
  return <Drawer.Root {...props}>{children}</Drawer.Root>;
}
export function App() {
  return (
    <div>
      <Drawer.Root direction="left" snapPoints={[0.5, 1]} dismissible={false}><Drawer.Content>a</Drawer.Content></Drawer.Root>
      <Sheet snapPoints={[0.5]} open>b</Sheet>
      <Toaster toastOptions={{}} position="top-center" />
      <DayPicker captionLayout="dropdown" locale={undefined} />
      <PanelGroup direction="vertical" autoSaveId="main"><Panel collapsible defaultSize={50}>c</Panel></PanelGroup>
      <Tabs.Root defaultValue="a" activationMode="manual" onFocus={() => {}}><Tabs.List loop={false}><Tabs.Trigger value="a">d</Tabs.Trigger></Tabs.List></Tabs.Root>
    </div>
  );
}`);
  const found = messages.flatMap((m) => {
    const prop = /`([^`]+)` of </.exec(m)?.[1];
    return prop ? [`${m.split(' ').slice(0, 2).join(' ')} ${prop}`] : [];
  });
  assert.deepEqual(found.sort(), ['info 20 activationMode', 'info 20 loop', 'warning 14 snapPoints', 'warning 15 snapPoints', 'warning 16 toastOptions', 'warning 17 captionLayout', 'warning 17 locale', 'warning 19 autoSaveId', 'warning 19 collapsible'].sort().map((line) => line.replace('19', '18').replace('20', '19')), messages.join('\n'));
});

test('what a part takes is read from the helper: a name it binds to an underscore is one it does not take', () => {
  const read = takesOf('lib-resizable', 'Panel')?.read ?? new Set();
  assert.deepEqual(['defaultSize', 'minSize', 'collapsible'].map((prop) => read.has(prop)), [true, true, false]);
  assert.equal(takesOf('lib-scroll-area', 'Corner')?.nothing, true);
  assert.equal(takesOf('lib-resizable', 'Nobody'), null);
});
