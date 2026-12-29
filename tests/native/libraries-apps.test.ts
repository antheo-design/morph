import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { render, type RenderOptions, type Screen } from '../../src/native-check/render/index.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** The rest of the mapped libraries, run: Next, input-otp, tooltips, the navigation menu and resizable panels. */
const FIXTURES = join(PACKAGE_ROOT, 'tests/fixtures/shadcn');
const SHADCN: Record<string, string> = Object.fromEntries([
  ...['ui', 'hooks'].flatMap((folder) => readdirSync(join(FIXTURES, folder)).map((name) => [`${folder}/${name}`, readFileSync(join(FIXTURES, folder, name), 'utf8')])),
  ['tsconfig.json', readFileSync(join(FIXTURES, 'tsconfig.json'), 'utf8')],
]);

async function run(app: string, options: RenderOptions = {}): Promise<Screen> {
  const { files } = await toNative({ 'App.tsx': app, ...SHADCN }, 'App.tsx');
  return render(files, { entry: 'App.tsx', component: 'App', ...options });
}

test('input-otp takes what is typed into its slots and says when it is full', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { InputOTP, InputOTPGroup, InputOTPSlot } from './ui/input-otp';
export function App() {
  const [code, setCode] = useState('');
  const [full, setFull] = useState('');
  return (
    <div>
      <p>code [{code}] full [{full}]</p>
      <InputOTP aria-label="Code" maxLength={3} value={code} onChange={setCode} onComplete={setFull}>
        <InputOTPGroup><InputOTPSlot index={0} /><InputOTPSlot index={1} /><InputOTPSlot index={2} /></InputOTPGroup>
      </InputOTP>
    </div>
  );
}`);
  await screen.type('Code', '12');
  assert.ok(screen.text().includes('code [12] full []'), screen.text());
  // typing adds to what is there, and nothing goes past the last slot
  await screen.type('Code', '34');
  assert.ok(screen.text().includes('code [123] full [123]'), screen.text());
  await screen.unmount();
});

test('a tooltip opens with a long press and a navigation menu with a press', needsKit, async () => {
  const screen = await run(`
import { NavigationMenu, NavigationMenuContent, NavigationMenuItem, NavigationMenuList, NavigationMenuTrigger } from './ui/navigation-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
export function App() {
  return (
    <div>
      <TooltipProvider><Tooltip><TooltipTrigger>Help</TooltipTrigger><TooltipContent>Saves your work</TooltipContent></Tooltip></TooltipProvider>
      <NavigationMenu><NavigationMenuList><NavigationMenuItem>
        <NavigationMenuTrigger>Products</NavigationMenuTrigger>
        <NavigationMenuContent>All of them</NavigationMenuContent>
      </NavigationMenuItem></NavigationMenuList></NavigationMenu>
    </div>
  );
}`);
  await screen.longPress('Help');
  assert.ok(screen.text().includes('Saves your work'), screen.text());
  await screen.back();
  await screen.press('Products');
  assert.ok(screen.text().includes('All of them') && !screen.text().includes('Saves your work'), screen.text());
  await screen.unmount();
});

test('a tooltip that is told to hide is there and not seen', needsKit, async () => {
  const screen = await run(`
import { useState } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
export function App() {
  const [narrow, setNarrow] = useState(false);
  return (
    <div>
      <button onClick={() => setNarrow(true)}>Fold</button>
      <TooltipProvider><Tooltip defaultOpen><TooltipTrigger>Mail</TooltipTrigger><TooltipContent hidden={!narrow}>Your mail</TooltipContent></Tooltip></TooltipProvider>
    </div>
  );
}`);
  assert.ok(!screen.text().includes('Your mail'), screen.text());
  await screen.press('Fold');
  assert.ok(screen.text().includes('Your mail'), screen.text());
  await screen.unmount();
});

test('resizable panels stand in the sizes they are given, and the line between them moves both', needsKit, async () => {
  const screen = await run(`
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable';
export function App() {
  return (
    <ResizablePanelGroup orientation="horizontal">
      <ResizablePanel defaultSize="25%">Side</ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel>Main</ResizablePanel>
    </ResizablePanelGroup>
  );
}`, { layout: () => ({ width: 400 }) });
  const shares = (): unknown[] => ['Side', 'Main'].map((text) => Math.round(Number(screen.findAll({ type: 'View', text }).findLast((view) => typeof view.style.flexGrow === 'number')?.style.flexGrow)));
  assert.deepEqual(shares(), [25, 75], screen.print());
  // 40 of 400 points is a tenth
  await screen.pan({ role: 'separator' }, { dx: 40 });
  assert.deepEqual(shares(), [35, 65], screen.print());
  await screen.unmount();
});

test('next/link, next/image, next/navigation and next-themes render on expo-router and expo-image', needsKit, async () => {
  const screen = await run(`
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
export function App() {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  return (
    <div>
      <p>theme {resolvedTheme}</p>
      <Image src="https://example.com/a.png" alt="A hill" width={80} height={40} />
      <Link href="/about">About us</Link>
      <button onClick={() => router.push('/next')}>Go on</button>
    </div>
  );
}`);
  assert.ok(screen.text().includes('theme light') && screen.text().includes('About us'), screen.text());
  assert.ok(screen.find('A hill'), screen.print());
  await screen.press('Go on');
  await screen.press('About us');
  assert.deepEqual(screen.calls.filter((c) => c.module === 'expo-router').map((c) => c.args[0]), ['/next', '/about']);
  await screen.unmount();
});
