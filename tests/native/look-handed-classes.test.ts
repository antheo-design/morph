import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** Classes that a component of one file hands to one of another, where a row of a table cannot say what they do. */

const BUTTON = `import type { ReactNode } from 'react';
const cx = (...all: (string | false | undefined)[]) => all.filter(Boolean).join(' ');
export function Btn({ className, children, ...rest }: { className?: string; children: ReactNode; title?: string }) {
  return <button type="button" {...rest} className={cx('btn', className)}>{children}</button>;
}`;
const CSS = `@keyframes land { from { transform: translateY(8px) } to { transform: none } }
.btn { height: 20px; padding: 0 10px; background: #111111; color: #ffffff; border: 0 }
.tall { height: 2em; font-size: 20px }
.hot:active { background: #ff0000 }
.pop { animation: land .3s ease-out both }
.row .side { margin-left: 7px }`;

test('a handed class can hang on the element, ask for a finger and run', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './a.css';
import { Btn } from './button';
export function App({ on }: { on: boolean }) { return <div className="row"><Btn>One</Btn><Btn className="tall">Two</Btn><Btn className={on ? 'pop hot' : 'side'}>Three</Btn></div>; }`,
    'button.tsx': BUTTON,
    'a.css': CSS,
  }, { props: { on: false } });
  assert.deepEqual(app.said, []);
  const box = (words: string): Record<string, unknown> => app.screen.get(words).style;
  // 2em of the class's own 20px, not of the button's
  assert.deepEqual([box('One').height, box('Two').height, app.look('Two').fontSize], [20, 40, 20]);
  assert.deepEqual([box('One').marginLeft, box('Three').marginLeft], [undefined, 7]);
  await app.screen.fire('Three', 'onPressIn');
  assert.equal(box('Three').backgroundColor, '#111111');
  await app.screen.fire('Three', 'onPressOut');
  await app.screen.update({ on: true });
  await app.screen.advance(1000);
  assert.equal(box('Three').marginLeft, undefined);
  await app.screen.fire('Three', 'onPressIn');
  assert.deepEqual([box('Three').backgroundColor, box('One').backgroundColor], ['#ff0000', '#111111']);
  await app.screen.fire('Three', 'onPressOut');
  assert.equal(box('Three').backgroundColor, '#111111');
  await app.screen.unmount();
});

/** A button that is handed its classes by way of what is written between the two, whose own height hangs on its font. */
const by = (way: string, use = '<Outer className="tall">Two</Outer>') => shown({
  'src.tsx': `import './a.css';
import { Btn } from './button';
import type { ReactNode } from 'react';
type Given = { className?: string; children: ReactNode; title?: string };
${way}
export function App() { return <div className="row">${use}</div>; }`,
  'button.tsx': BUTTON,
  'a.css': CSS,
});

test('classes are followed through a copy of the props, a whole props object and a part of a table', needsKit, async () => {
  const ways: [string, string?][] = [
    // a copy that only loses parts
    ["export function Outer(props: Given) { const kept: Record<string, unknown> = { ...props }; for (const key of ['title']) delete kept[key]; return <Btn {...(kept as Given)} />; }"],
    ["function Inner({ given }: { given: Given }) { return <Btn className={given.className}>{given.children}</Btn>; }\nexport function Outer(props: Given) { return <Inner given={props} />; }"],
    ["const KINDS = { a: { note: 'x', title: 'Hi', className: 'tall' }, b: { note: 'y', title: 'Ho', className: 'tall hot' } };\nexport function Outer({ kind }: { kind: 'a' | 'b' }) { const { note, ...content } = KINDS[kind]; return <div title={note}><Btn {...content}>Two</Btn></div>; }", '<Outer kind="a" />'],
  ];
  for (const [way, use] of ways) {
    const app = await by(way, use);
    assert.deepEqual(app.said, [], way);
    assert.deepEqual([app.screen.get('Two').style.height, app.look('Two').fontSize], [40, 20], way);
    await app.screen.unmount();
  }
});

test('a copy of the props that is written to, or handed on, says nothing for certain: every class of the project counts', needsKit, async () => {
  for (const change of ["kept.className = 'hot';", 'Object.assign(kept, more);']) {
    const app = await by(`const more = { className: 'hot' };\nexport function Outer(props: Given) { const kept: Given = { ...props }; ${change} return <Btn {...kept} />; }`);
    assert.match(app.said.join('\n'), /hot is handed to this element, and a class that is handed over cannot ask whether the element is pressed/, change);
    await app.screen.unmount();
  }
});

test('the class of a font from another file is known, and is no reason to look any class up', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './a.css';
import { serif } from './font';
import { Btn } from './button';
export function App() { return <div className="row"><Btn className={serif.className}>One</Btn></div>; }`,
    'font.ts': "import { Source_Serif_4 } from 'next/font/google';\nexport const serif = Source_Serif_4({ subsets: ['latin'], variable: '--serif' });",
    'button.tsx': BUTTON,
    'a.css': CSS,
  });
  assert.ok(!app.said.some((one) => /hot|pop|tall/.test(one)), app.said.join('\n'));
  assert.match(String(app.look('One').fontFamily), /Source Serif/);
});

test('a handed class can fade a shape of a drawing', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import './a.css';
import { Dot } from './dot';
export function App() { return <svg viewBox="0 0 10 10"><Dot /><Dot className="faint" /></svg>; }`,
    'dot.tsx': 'export function Dot({ className }: { className?: string }) { return <rect className={className} x={1} y={1} width={3} height={3} />; }',
    'a.css': '.faint { opacity: .3 }',
  });
  assert.deepEqual(app.said, []);
  const dots = app.screen.findAll({ type: 'Rect' }).map(({ props, style }) => Number(props.opacity ?? style.opacity ?? 1));
  assert.deepEqual(dots, [1, 0.3]);
});

const CLASSES = `import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
export const cn = (...all: ClassValue[]) => twMerge(clsx(all));`;

test('classes handed to an element whose tag is a value are weighed against its own', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { Btn } from './button';
export function App() { return <div className="group/row relative"><Btn>one</Btn><Btn className="absolute inset-e-1 h-7 px-2">two</Btn><Btn asChild className="px-1"><a href="https://x.example">three</a></Btn></div>; }`,
    'button.tsx': `import { Slot } from '@radix-ui/react-slot';
import type { ComponentProps } from 'react';
import { cn } from './cn';
export function Btn({ className, asChild, ...rest }: ComponentProps<'button'> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={cn('h-9 px-4 text-sm', className)} {...rest} />;
}`,
    'cn.ts': CLASSES,
  });
  assert.deepEqual(app.said, []);
  const box = (words: string): unknown[] => {
    const { height, position, paddingHorizontal, paddingLeft = paddingHorizontal } = app.screen.get(words).style;
    return [height, position, paddingLeft];
  };
  assert.deepEqual([box('one'), box('two')], [[36, undefined, 16], [28, 'absolute', 8]]);
  await app.screen.unmount();
});

test('classes handed to a part of a library are weighed against its own', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { Tab, Tabs } from './tabs';
export function App() { return <Tabs defaultValue="a"><Tab value="a">one</Tab><Tab value="b" size="sm" className="px-5 data-[state=active]:bg-[#ff0000]">two</Tab></Tabs>; }`,
    'tabs.tsx': `import * as T from '@radix-ui/react-tabs';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from './cn';
export function Tabs({ defaultValue, children }: { defaultValue: string; children: ReactNode }) { return <T.Root defaultValue={defaultValue}><T.List>{children}</T.List></T.Root>; }
export function Tab({ className, size = 'default', ...rest }: ComponentProps<typeof T.Trigger> & { size?: 'default' | 'sm' }) {
  return <T.Trigger data-size={size} className={cn('px-2 data-[size=default]:h-9 data-[size=sm]:h-8 data-[state=active]:bg-[#00ff00]', className)} {...rest} />;
}`,
    'cn.ts': CLASSES,
  });
  assert.deepEqual(app.said, []);
  const box = (words: string): unknown[] => ['height', 'paddingHorizontal', 'backgroundColor'].map((key) => app.screen.get(words).style[key]);
  assert.deepEqual([box('one'), box('two')], [[36, 8, '#00ff00'], [32, 20, undefined]]);
  await app.screen.press('two');
  assert.deepEqual([box('one')[2], box('two')[2]], [undefined, '#ff0000']);
  await app.screen.unmount();
});

test('a class for a state that is handed over holds while the element is in it', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { Field, Row } from './parts';
export function App() { return <ul><Row className="last:pb-0"><Field label="name" className="focus:bg-[#ff0000]" /></Row><Row><Field label="town" /></Row><Row className="last:pb-0">end</Row></ul>; }`,
    'parts.tsx': `import type { ReactNode } from 'react';
import { cn } from './cn';
export function Field({ label, className }: { label: string; className?: string }) { return <input aria-label={label} className={cn('h-9 bg-white', className)} />; }
export function Row({ className, children }: { className?: string; children: ReactNode }) { return <li className={cn('pb-4', className)}>{children}</li>; }`,
    'cn.ts': CLASSES,
  });
  assert.deepEqual(app.said, []);
  const paint = (label: string): unknown => app.screen.get({ name: label }).style.backgroundColor;
  await app.screen.fire({ name: 'name' }, 'onFocus');
  await app.screen.fire({ name: 'town' }, 'onFocus');
  assert.deepEqual([paint('name'), paint('town')], ['#ff0000', '#ffffff']);
  await app.screen.fire({ name: 'name' }, 'onBlur');
  assert.equal(paint('name'), '#ffffff');
  await app.screen.unmount();
});

test('a style handed to a part of a library gives its words what it says about text, in every state', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { Tab, Tabs } from './tabs';
export function App() { return <Tabs><Tab value="a" style={{ color: '#ff0000', padding: 3 }}>one</Tab><Tab value="b" className="data-[state=active]:font-bold">two</Tab></Tabs>; }`,
    'tabs.tsx': `import * as T from '@radix-ui/react-tabs';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from './cn';
export function Tabs({ children }: { children: ReactNode }) { return <T.Root defaultValue="a"><T.List>{children}</T.List></T.Root>; }
export function Tab({ className, ...rest }: ComponentProps<typeof T.Trigger>) { return <T.Trigger className={cn('text-[#0000ff]', className)} {...rest} />; }`,
    'cn.ts': CLASSES,
  });
  assert.deepEqual(app.said, []);
  const ink = (words: string): unknown[] => ['color', 'fontWeight'].map((key) => app.look(words)[key]);
  assert.deepEqual([ink('one')[0], ink('two')[0]], ['#ff0000', '#0000ff']);
  await app.screen.press('two');
  assert.match(String(ink('two')[1]), /^(?:700|bold)$/);
  await app.screen.unmount();
});

test('a class for a part of an element that is handed over is there: a placeholder, and what stands before or after', needsKit, async () => {
  const app = await shown({
    'src.tsx': `import { Box, Field } from './parts';
export function App() { return <div><Box className="before:content-['new'] before:text-[#ff0000] after:absolute after:inset-0 after:bg-[#00ff00] after:content-['']">one</Box><Box>two</Box><Field label="town" className="placeholder:text-[#0000ff]" /><Field label="name" /></div>; }`,
    'parts.tsx': `import type { ReactNode } from 'react';
import { cn } from './cn';
export function Box({ className, children }: { className?: string; children?: ReactNode }) { return <div className={cn('relative p-2', className)}><p>{children}</p></div>; }
export function Field({ label, className }: { label: string; className?: string }) { return <input aria-label={label} placeholder="here" className={cn('h-9', className)} />; }`,
    'cn.ts': CLASSES,
  });
  assert.deepEqual(app.said, []);
  assert.match(app.screen.text(), /new\s*one\s*two/);
  assert.equal(app.look('new')['color'], '#ff0000');
  assert.equal(app.screen.findAll({ type: 'View' }).filter((view) => view.style['backgroundColor'] === '#00ff00').length, 1);
  assert.equal(app.screen.get({ name: 'town' }).props['placeholderTextColor'], '#0000ff');
  assert.equal(app.screen.get({ name: 'name' }).props['placeholderTextColor'], undefined);
  await app.screen.unmount();
});

test('an element of any tag keeps the style of its words when another component dresses it, and rules that ask for it reach what is put in it', needsKit, async () => {
  const { screen, looks, said: warnings } = await shown({
    'src.tsx': `import './app.css';
import type { ComponentProps, ComponentPropsWithRef } from 'react';
const Any = ({ as: Tag = 'button', className, children, ...rest }: ComponentPropsWithRef<'button'> & { as?: any; [more: string]: any }) => <Tag {...rest} className={\`btn \${className ?? ''}\`}>{children}</Tag>;
const Big = ({ className, children, ...rest }: ComponentProps<typeof Any>) => <Any {...rest} className={\`big \${className ?? ''}\`}>{children}</Any>;
export function App() { return <div><Big>Two</Big><Any><b>One</b></Any></div>; }`,
    'app.css': '.btn { color: #ff0000; font-size: 20px; } .big { padding: 20px; letter-spacing: 1px; } .btn b { font-style: italic; }',
  });
  assert.deepEqual(warnings, []);
  const style = (words: string): unknown[] => ['color', 'fontSize', 'letterSpacing', 'fontStyle'].map((name) => looks(words)[0]?.[name]);
  assert.deepEqual([style('Two'), style('One')], [['#ff0000', 20, 1, undefined], ['#ff0000', 20, undefined, 'italic']]);
  await screen.unmount();
});
