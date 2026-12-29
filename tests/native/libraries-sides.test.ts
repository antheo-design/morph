import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { render, type NativeElement, type PanOptions, type Screen } from '../../src/native-check/render/index.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** Styles that ask on which side something opened, and the drawer, which comes from one: shadcn/ui's own files on a phone. */

const fixture = (path: string): string => readFileSync(join(PACKAGE_ROOT, 'tests/fixtures/shadcn', path), 'utf8');
const files = (...ui: string[]): Record<string, string> => ({ 'tsconfig.json': fixture('tsconfig.json'), ...Object.fromEntries(ui.map((name) => [`ui/${name}.tsx`, fixture(`ui/${name}.tsx`)])) });

const styleOf = (view: NativeElement | null | undefined): Record<string, unknown> => view?.style ?? {};
const only = (style: Record<string, unknown>, ...names: string[]): Record<string, unknown> => Object.fromEntries(names.filter((n) => style[n] !== undefined).map((n) => [n, style[n]]));
/** How far something is moved, along whichever way. */
const moved = (view: NativeElement | null): number => {
  const [move] = (styleOf(view).transform ?? []) as { translateX?: number; translateY?: number }[];
  return Math.round(move?.translateX ?? move?.translateY ?? 0) + 0;
};

const is = (id: string) => (view: NativeElement): boolean => (view.props['nativeID'] ?? view.props['id']) === id;

const SIZE = { width: 300, height: 400 };

async function drawer(direction: string, more = ''): Promise<Screen> {
  const app = `
import { useState } from 'react';
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from './ui/drawer';
export function App() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <p>{open ? 'is open' : 'is closed'}</p>
      <Drawer open={open} onOpenChange={setOpen} direction="${direction}" ${more}>
        <DrawerTrigger>Open</DrawerTrigger>
        <DrawerContent id="sheet"><DrawerTitle>Filters</DrawerTitle></DrawerContent>
      </Drawer>
    </div>
  );
}`;
  const out = await toNative({ 'App.tsx': app, ...files('drawer') }, 'App.tsx', { webViews: false });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const screen = await render(out.files, { entry: 'App.tsx', component: 'App', layout: (view) => (is('sheet')(view) ? SIZE : null) });
  await screen.press('Open');
  return screen;
}

const sheetOf = (screen: Screen): NativeElement | null => all(screen.tree()).find(is('sheet')) ?? null;
const all = (views: readonly NativeElement[]): NativeElement[] => views.flatMap((view) => [view, ...all(view.children.filter((c): c is NativeElement => typeof c === 'object'))]);

test('a drawer stands at the edge it is told, with the corners and the line of that edge', needsKit, async () => {
  const placed: Record<string, unknown> = {};
  for (const direction of ['top', 'right', 'bottom', 'left']) {
    const screen = await drawer(direction);
    placed[direction] = only(styleOf(sheetOf(screen)), 'top', 'right', 'bottom', 'left', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'width');
    await screen.unmount();
  }
  assert.deepEqual(placed, {
    top: { top: 0, left: 0, right: 0, borderBottomWidth: 1 },
    right: { top: 0, right: 0, bottom: 0, borderLeftWidth: 1, width: '75%' },
    bottom: { left: 0, right: 0, bottom: 0, borderTopWidth: 1 },
    left: { top: 0, bottom: 0, left: 0, borderRightWidth: 1, width: '75%' },
  });
});

test('only the drawer from below shows its handle, which asks the drawer around it', needsKit, async () => {
  const shown = async (direction: string): Promise<number> => {
    const screen = await drawer(direction);
    const bars = all(sheetOf(screen)?.children.filter((c): c is NativeElement => typeof c === 'object') ?? []).filter((view) => styleOf(view).width === 100 && styleOf(view).display !== 'none');
    await screen.unmount();
    return bars.length;
  };
  assert.deepEqual([await shown('bottom'), await shown('top')], [1, 0]);
});

test('a drawer slides in from its edge, comes back from a short drag and goes with a long one', needsKit, async () => {
  for (const [direction, away] of [['bottom', { dy: 1 }], ['left', { dx: -1 }]] as const) {
    const screen = await drawer(direction);
    const length = direction === 'bottom' ? SIZE.height : SIZE.width;
    const sign = direction === 'bottom' ? 1 : -1;
    assert.ok(Math.abs(moved(sheetOf(screen))) > 0, `${direction}: it starts away from its place`);
    await screen.advance(600);
    assert.equal(moved(sheetOf(screen)), 0, `${direction}: it arrives`);

    const sheet = (): NativeElement => sheetOf(screen) as NativeElement;
    const by = (points: number): PanOptions => ({ ...('dy' in away ? { dy: away.dy * points } : { dx: away.dx * points }), ms: 800 });
    await screen.pan(sheet(), by(40));
    await screen.advance(600);
    assert.equal(moved(sheetOf(screen)), 0, `${direction}: 40 points are too few`);
    assert.match(screen.text(), /is open/);

    await screen.pan(sheet(), by(length * 0.6));
    assert.equal(Math.sign(moved(sheetOf(screen))), sign, `${direction}: it follows the finger to its own edge`);
    await screen.advance(600);
    assert.match(screen.text(), /is closed/, direction);
    assert.equal(sheetOf(screen), null);
    await screen.unmount();
  }
});

test('a drawer that is not to be left stays when it is dragged', needsKit, async () => {
  const screen = await drawer('bottom', 'dismissible={false}');
  await screen.advance(600);
  await screen.pan(sheetOf(screen) as NativeElement, { dy: 350, ms: 800 });
  assert.equal(moved(sheetOf(screen)), 0);
  await screen.advance(600);
  assert.match(screen.text(), /is open/);
  await screen.unmount();
});

test('a popover that finds no room on its side has the look of the side it opens on', needsKit, async () => {
  const app = `
import * as Popover from '@radix-ui/react-popover';
export function App() {
  return (
    <Popover.Root>
      <Popover.Trigger id="anchor">Open</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content id="box" side="bottom" className="group data-[side=bottom]:mb-1 data-[side=bottom]:bg-green-500 data-[side=top]:bg-red-500">
          <p className="group-data-[side=top]:text-white">Words</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}`;
  const out = await toNative({ 'App.tsx': app }, 'App.tsx', { webViews: false });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const looks = async (y: number): Promise<unknown[]> => {
    const screen = await render(out.files, { entry: 'App.tsx', component: 'App', layout: (view) => (view.text === 'Open' ? { x: 100, y, width: 80, height: 30 } : is('box')(view) ? { width: 200, height: 300 } : null) });
    await screen.press('Open');
    const box = all(screen.tree()).find(is('box'));
    const words = all(screen.tree()).find((view) => view.type === 'Text' && view.text === 'Words');
    const found = [styleOf(box).backgroundColor, styleOf(words).color];
    await screen.unmount();
    return found;
  };
  const [low, high] = [await looks(700), await looks(100)];
  assert.deepEqual([low[1], high[1]], ['#ffffff', '#000000']);
  assert.notEqual(low[0], high[0]);
});
