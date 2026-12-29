import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type Screen } from '../../src/native-check/render/index.js';
import { shown } from './shown.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** `group-data-[size=sm]/item:p-2` in one component asks an element of another: the one tells the other when the app runs. */

const loud = (diagnostics: readonly { severity: string; message: string }[]): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);

async function convert(source: string): Promise<{ files: Awaited<ReturnType<typeof toNative>>['files']; text: string }> {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(diagnostics), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
  return { files, text: text('src.tsx') };
}

const styleOf = (screen: Screen, id: string): Record<string, unknown> => {
  const [found] = screen.findAll({}).filter((e) => (e.props['nativeID'] ?? e.props['id']) === id);
  assert.ok(found, `nothing on the screen has the id ${id}`);
  return found.style as Record<string, unknown>;
};

const ITEM = `import type { ComponentProps, ReactNode } from 'react';
export function Item({ size = 'default', className, ...props }: ComponentProps<'div'> & { size?: string }) {
  return <div data-slot="item" data-size={size} className="group/item flex" {...props} />;
}
export function Media({ id, children }: { id: string; children?: ReactNode }) {
  return <div id={id} className="p-4 group-data-[size=sm]/item:p-2 group-data-[active]/item:bg-[#112233]">{children}</div>;
}
`;

test('a component inside asks what the group of another says of itself, also when that changes', needsKit, async () => {
  const { files } = await convert(`${ITEM}
export function Page({ size, active }: { size?: string; active?: boolean }) {
  return <div><Item size={size} data-active={active}><Media id="in" /></Item><Media id="out" /></div>;
}
`);
  const screen = await render(files, { entry: 'src.tsx', component: 'Page', props: {} });
  assert.equal(styleOf(screen, 'in')['paddingTop'] ?? styleOf(screen, 'in')['padding'], 16);
  await screen.update({ size: 'sm', active: true });
  assert.equal(styleOf(screen, 'in')['paddingTop'] ?? styleOf(screen, 'in')['padding'], 8);
  assert.equal(styleOf(screen, 'in')['backgroundColor'], '#112233');
  // the one beside the group is in none
  assert.equal(styleOf(screen, 'out')['paddingTop'] ?? styleOf(screen, 'out')['padding'], 16);
  assert.equal(styleOf(screen, 'out')['backgroundColor'], undefined);
  await screen.update({ size: 'default', active: undefined });
  assert.equal(styleOf(screen, 'in')['paddingTop'] ?? styleOf(screen, 'in')['padding'], 16);
  assert.equal(styleOf(screen, 'in')['backgroundColor'], undefined);
  await screen.unmount();
});

test('one group in another: any around counts, as in a style sheet, and names are kept apart', needsKit, async () => {
  const { files } = await convert(`${ITEM}
export function Other({ children }: { children?: ReactNode }) { return <div data-size="sm" className="group/other">{children}</div>; }
export function Page({ outer, inner }: { outer?: string; inner?: string }) {
  return <Item size={outer}><Item size={inner}><Media id="deep" /></Item><Other><Media id="side" /></Other></Item>;
}
`);
  for (const [outer, inner, deep, side] of [['sm', 'lg', 8, 8], ['lg', 'sm', 8, 16], ['lg', 'lg', 16, 16]] as const) {
    const screen = await render(files, { entry: 'src.tsx', component: 'Page', props: { outer, inner } });
    const padding = (id: string): unknown => styleOf(screen, id)['paddingTop'] ?? styleOf(screen, id)['padding'];
    assert.deepEqual([padding('deep'), padding('side')], [deep, side], `${outer} around ${inner}`);
    await screen.unmount();
  }
});

test('rows of a list are groups of their own and keep their keys', needsKit, async () => {
  const { files, text } = await convert(`${ITEM}
export function Page({ rows }: { rows: { id: string; size: string }[] }) {
  return <div>{rows.map((row) => <div key={row.id} data-size={row.size} className="group/item"><Media id={row.id} /></div>)}</div>;
}
`);
  assert.match(text, /key=\{row\.id\}/);
  const screen = await render(files, { entry: 'src.tsx', component: 'Page', props: { rows: [{ id: 'a', size: 'sm' }, { id: 'b', size: 'lg' }] } });
  assert.deepEqual(['a', 'b'].map((id) => styleOf(screen, id)['paddingTop'] ?? styleOf(screen, id)['padding']), [8, 16]);
  await screen.update({ rows: [{ id: 'b', size: 'sm' }, { id: 'a', size: 'lg' }] });
  assert.deepEqual(['a', 'b'].map((id) => styleOf(screen, id)['paddingTop'] ?? styleOf(screen, id)['padding']), [16, 8]);
  await screen.unmount();
});

test('what is asked with a hover, or of a peer in another component, is still said', needsKit, async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `export function Label() { return <span className="peer-disabled:opacity-50">Name</span>; }` }, 'src.tsx', { webViews: false });
  assert.equal(loud(diagnostics).length, 1);
  assert.match(loud(diagnostics)[0] ?? '', /peer/);
});

test('a component that nobody asks tells nothing', needsKit, async () => {
  const { text } = await convert(`export function Card({ size }: { size: string }) { return <div data-size={size} className="group/card p-2">x</div>; }`);
  assert.doesNotMatch(text, /GroupScope/);
});

test('a part of a library tells the components in it what it is in', needsKit, async () => {
  const { files } = await convert(`import * as Collapsible from '@radix-ui/react-collapsible';
function Arrow() { return <span id="arrow" className="opacity-50 group-data-[state=open]/box:opacity-100">x</span>; }
export function Box() {
  return <Collapsible.Root className="group/box"><Collapsible.Trigger>Open</Collapsible.Trigger><Arrow /></Collapsible.Root>;
}
`);
  const screen = await render(files, { entry: 'src.tsx', component: 'Box', props: {} });
  assert.equal(styleOf(screen, 'arrow')['opacity'], 0.5);
  await screen.press({ role: 'button' });
  assert.equal(styleOf(screen, 'arrow')['opacity'] ?? 1, 1);
  await screen.unmount();
});

test('an attribute that comes with the props is asked of them, on the element and by what is inside it', needsKit, async () => {
  const { files } = await convert(`import type { ComponentProps } from 'react';
function Day({ className, children, ...props }: ComponentProps<'div'>) {
  return <div className="group/day p-1 data-[picked=yes]:p-3 data-busy:opacity-50" {...props}><span id="word" className="group-data-[picked=yes]/day:underline">{children}</span></div>;
}
export function Page({ picked, busy }: { picked?: string; busy?: boolean }) { return <Day id="day" data-picked={picked} data-busy={busy}>4</Day>; }
`);
  const screen = await render(files, { entry: 'src.tsx', component: 'Page', props: { picked: 'yes' } });
  const look = (): unknown[] => [styleOf(screen, 'day')['padding'] ?? styleOf(screen, 'day')['paddingTop'], styleOf(screen, 'day')['opacity'] ?? 1, styleOf(screen, 'word')['textDecorationLine'] ?? 'none'];
  assert.deepEqual(look(), [12, 1, 'underline']);
  await screen.update({ picked: 'no', busy: true });
  assert.deepEqual(look(), [4, 0.5, 'none']);
  await screen.unmount();
});

test('a part of a library that holds bare words tells them too, and hears its own state', needsKit, async () => {
  const { files } = await convert(`import * as Collapsible from '@radix-ui/react-collapsible';
function Arrow() { return <span id="arrow" className="opacity-50 group-data-[state=open]/box:opacity-100">x</span>; }
export function Box() {
  return <Collapsible.Root><Collapsible.Trigger className="group/box">Open<Arrow /></Collapsible.Trigger></Collapsible.Root>;
}
`);
  const screen = await render(files, { entry: 'src.tsx', component: 'Box', props: {} });
  assert.equal(styleOf(screen, 'arrow')['opacity'], 0.5);
  await screen.press({ role: 'button' });
  assert.equal(styleOf(screen, 'arrow')['opacity'] ?? 1, 1);
  await screen.unmount();
});

test('a class that is handed over and asks an attribute is one of the element, which knows it', needsKit, async () => {
  const app = await shown(`import type { ComponentProps } from 'react';
function Tile({ className, ...props }: ComponentProps<'div'>) { return <div className={\`p-1 \${className ?? ''}\`} {...props} />; }
export function Page({ on }: { on: boolean }) { return <main><Tile data-testid="tile" data-selected={on} className="data-[selected=true]:bg-[#112233]" /><Tile data-testid="other" /></main>; }
`, { component: 'Page', props: { on: true } });
  const fills = (): unknown[] => ['tile', 'other'].map((testID) => app.screen.get({ testID }).style.backgroundColor);
  assert.deepEqual([app.said, fills()], [[], ['#112233', undefined]]);
  await app.screen.update({ on: false });
  assert.deepEqual(fills(), [undefined, undefined]);
});

test('each entry of a list that opens by itself, or as a part of a library, tells what is in it', needsKit, async () => {
  const { files } = await convert(`import * as Accordion from '@radix-ui/react-accordion';
const entries = ['one', 'two'];
export function Page() {
  return (
    <main>
      {entries.map((e) => <details key={e} open={e === 'two'} className="group p-2"><summary>{e}<span id={'tag-' + e} className="opacity-50 group-open:opacity-100">x</span></summary><p>More</p></details>)}
      <Accordion.Root type="single">
        {entries.map((e) => <Accordion.Item key={e} value={e} className="group"><Accordion.Header><Accordion.Trigger>part {e}<span id={'part-' + e} className="opacity-50 group-data-[state=open]:opacity-100">x</span></Accordion.Trigger></Accordion.Header></Accordion.Item>)}
      </Accordion.Root>
    </main>
  );
}
`);
  const screen = await render(files, { entry: 'src.tsx', component: 'Page', props: {} });
  const seen = (): unknown[] => ['tag-one', 'tag-two', 'part-one', 'part-two'].map((id) => styleOf(screen, id)['opacity'] ?? 1);
  assert.deepEqual(seen(), [0.5, 1, 0.5, 0.5]);
  const press = async (at: number): Promise<void> => void (await screen.press(screen.findAll({ role: 'button' })[at]!));
  await press(0);
  await press(3);
  assert.deepEqual(seen(), [1, 1, 0.5, 1]);
  await press(2);
  await press(1);
  assert.deepEqual(seen(), [1, 0.5, 1, 0.5]);
  await screen.unmount();
});
