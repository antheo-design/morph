import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as React from 'react';
import type { ReactNode } from 'react';
import { render, type NativeElement, type RenderOptions } from '../../src/native-check/render/index.js';
import type { StandIn } from '../../src/native-check/render/phone.js';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import { needsKit } from '../native.js';
import { throughPasses } from './passes.js';

/**
 * The icons of a web package run on a phone as they are: a function that gives an `<svg>`. The packages here are written
 * the ways the real ones are: a plain function (Remix), `forwardRef` with everything handed on (Heroicons), a consumer of
 * a context around it (React Icons), a component in a component with `useContext` (Phosphor).
 */

type Props = Record<string, unknown>;
/** The packages, on the React that draws the screen: the hooks of an icon are its own. */
function packages({ createContext, createElement, forwardRef, useContext }: typeof React) {
  const path = (d: string): ReactNode => createElement('path', { d, strokeLinecap: 'round' });

  const heroicons = { PlusIcon: forwardRef<unknown, Props>(({ title, titleId, ...props }, ref) => createElement('svg', { fill: 'none', viewBox: '0 0 24 24', strokeWidth: 1.5, stroke: 'currentColor', 'aria-hidden': 'true', ref, 'aria-labelledby': titleId, ...props } as object, title ? createElement('title', null, title as string) : null, path('M1'))) };
  const remix = { RiAddLine: ({ color = 'currentColor', size = 24, className, ...props }: Props) => createElement('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: color, ...props, className: `remixicon ${className ?? ''}` } as object, path('M2')) };
  const Conf = createContext<Props>({});
  const Base = ({ attr, size, children, ...props }: Props): ReactNode =>
    createElement(Conf.Consumer, null, ((conf: Props) => createElement('svg', { stroke: 'currentColor', fill: 'currentColor', ...(attr as object), ...props, style: { color: props.color ?? conf.color, ...(props.style as object) }, height: size ?? conf.size ?? '1em', width: size ?? conf.size ?? '1em' } as object, children as ReactNode)) as unknown as ReactNode);
  const fa = { FaUser: (props: Props) => createElement(Base, { attr: { viewBox: '0 0 512 512' }, ...props }, path('M3')) };
  const Told = createContext<Props>({ size: '1em', color: 'currentColor' });
  const Weighted = forwardRef<unknown, Props>(({ weight = 'regular', weights, size, color, ...props }, ref) => {
    const told = useContext(Told);
    return createElement('svg', { ref, width: size ?? told.size, height: size ?? told.size, fill: color ?? told.color, viewBox: '0 0 256 256', ...props } as object, (weights as Props)[weight as string] as ReactNode);
  });
  const phosphor = { Heart: forwardRef<unknown, Props>((props, ref) => createElement(Weighted, { ...props, ref, weights: { regular: path('M4'), bold: path('M5') } } as Props)) };
  return { heroicons, remix, fa, phosphor, icons: { IconContext: Conf } };
}

let made: ReturnType<typeof packages> | null = null;
const of = (name: keyof ReturnType<typeof packages>): StandIn => (phone) => (made ??= packages(phone.React as unknown as typeof React))[name];
const modules: RenderOptions['modules'] = {
  '@heroicons/react/24/outline': of('heroicons'),
  '@remixicon/react': of('remix'),
  'react-icons': of('icons'),
  'react-icons/fa': of('fa'),
  '@phosphor-icons/react': of('phosphor'),
};

async function drawn(source: string, props: Props = {}): Promise<{ svgs: () => { props: Props; d: unknown }[]; said: string[]; code: string; press: (label: string) => Promise<unknown> }> {
  const out = await throughPasses({ 'src.tsx': source }, NATIVE_PASSES);
  made = null;
  const screen = await render(out.files, { entry: 'src.tsx', component: 'App', props, modules });
  const all = (elements: readonly (NativeElement | string)[]): NativeElement[] => elements.flatMap((e) => (typeof e === 'string' ? [] : [e, ...all(e.children)]));
  const shapes = (kind: RegExp, within: readonly (NativeElement | string)[] = screen.tree()): NativeElement[] => all(within).filter((e) => kind.test(e.type));
  return {
    svgs: () => shapes(/^(?:RNSVG)?Svg(?:View)?$/).map((svg) => ({ props: { ...svg.props, style: svg.style }, d: shapes(/Path$/, svg.children)[0]?.props['d'] })),
    said: out.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`),
    code: out.text('src.tsx'),
    press: (label) => screen.press(label),
  };
}
const facts = ({ props, d }: { props: Props; d: unknown }): unknown[] => [d, props['width'], props['height'], props['color']];

test('the icons of any web package are drawn, in the size and the colour their classes say', needsKit, async () => {
  const { svgs, said } = await drawn(`import { PlusIcon } from '@heroicons/react/24/outline';
import { RiAddLine } from '@remixicon/react';
import { FaUser } from 'react-icons/fa';
import { Heart } from '@phosphor-icons/react';
export function App() {
  return <div className="text-[#112233]"><PlusIcon className="h-5 w-5 text-[#445566]" /><RiAddLine className="size-4" /><p className="text-xl"><FaUser /></p><Heart size={32} weight="bold" color="#aabbcc" /></div>;
}
`);
  assert.deepEqual(said.filter((s) => !s.includes('TS2307')), []);
  assert.deepEqual(svgs().map(facts), [['M1', 20, 20, '#445566'], ['M2', 16, 16, '#112233'], ['M3', 20, 20, '#112233'], ['M5', 32, 32, '#aabbcc']]);
});

test('an icon that is handed over, taken out of a list or of the whole package is one too, and hears a press', needsKit, async () => {
  const { svgs, said, press, code } = await drawn(`import { useState } from 'react';
import * as Icons from '@heroicons/react/24/outline';
import { IconContext, type IconType } from 'react-icons';
import { FaUser } from 'react-icons/fa';
const links: { name: string; icon: IconType }[] = [{ name: 'me', icon: FaUser }];
export function App() {
  const [size, setSize] = useState(12);
  return (
    <main>
      <Icons.PlusIcon aria-label="Grow" className="shrink-0" width={size} height={size} onClick={() => setSize(40)} />
      <IconContext.Provider value={{ size: '2em', color: '#123456' }}>{links.map(({ name, icon: Icon }) => <Icon key={name} className="opacity-50" />)}</IconContext.Provider>
    </main>
  );
}
`);
  assert.deepEqual(said.filter((s) => !s.includes('TS2307')), [], code);
  assert.deepEqual(svgs().map(facts), [['M1', 12, 12, '#000000'], ['M3', 32, 32, '#123456']]);
  assert.equal((svgs()[1]?.props['style'] as Props)['opacity'], 0.5);
  await press('Grow');
  assert.deepEqual(svgs()[0] && facts(svgs()[0]!), ['M1', 40, 40, '#000000']);
});

test('icons that a file passes on are drawn where they are used', needsKit, async () => {
  const out = await throughPasses({
    'src.tsx': `import { Plus, icons } from './icons';\nexport function App() { return <div><Plus className="size-6" /><icons.add className="size-3" /></div>; }`,
    'icons.ts': `import { RiAddLine } from '@remixicon/react';\nexport { PlusIcon as Plus } from '@heroicons/react/24/outline';\nexport const icons = { add: RiAddLine };`,
  }, NATIVE_PASSES);
  assert.match(out.text('icons.ts'), /export const Plus = iconOf\(PlusWeb\)/);
  made = null;
  const screen = await render(out.files, { entry: 'src.tsx', component: 'App', props: {}, modules });
  assert.deepEqual(screen.findAll({}).filter((e) => /^(?:RNSVG)?Svg(?:View)?$/.test(e.type)).map((e) => [e.props['width'], e.props['height']]), [[24, 24], [12, 12]]);
});

test('what an icon loses is said', needsKit, async () => {
  const { said } = await drawn(`import { IconContext } from 'react-icons';
export function App() { return <IconContext.Provider value={{ className: 'text-red-500' }}><p>x</p></IconContext.Provider>; }
`);
  assert.ok(said.some((s) => s.includes('`className` in the value of <IconContext.Provider> does nothing here')), said.join('\n'));
});

test('a table that holds icons of a package beside drawings of its own gives each the size its class says', needsKit, async () => {
  const { svgs, said } = await drawn(`import { PlusIcon } from '@heroicons/react/24/outline';
import type { ComponentProps } from 'react';
interface MarkProps extends Partial<ComponentProps<'svg'>> { name: 'add' | 'mark' }
const Icons = {
  add: PlusIcon,
  mark: ({ ...props }: ComponentProps<'svg'>) => <svg viewBox="0 0 10 10" {...props}><path d="M9" fill="currentColor" /></svg>,
};
function Mark({ name, className, ...props }: MarkProps) {
  const Icon = Icons[name];
  return <Icon className={className} {...props} />;
}
export function App() {
  return <div className="text-[#112233]"><Icons.add className="size-4" /><Icons.mark className="size-5" /><Mark name="mark" className="size-6" strokeWidth={2} /></div>;
}
`);
  assert.deepEqual(said.filter((s) => !s.includes('TS2307')), []);
  // a size is said by the attributes of a drawing or by its style
  const size = ({ props, d }: { props: Props; d: unknown }): unknown[] => {
    const style = props['style'] as Props;
    return [d, style['width'] ?? props['width'], style['height'] ?? props['height'], style['color'] ?? props['color']];
  };
  assert.deepEqual(svgs().map(size), [['M1', 16, 16, '#112233'], ['M9', 20, 20, '#112233'], ['M9', 24, 24, '#112233']]);
});

test('a table with a small name is one of components only when all that is taken out of it is drawn', needsKit, async () => {
  const table = `import type { ComponentProps } from 'react';
const icons = {
  mark: (p: ComponentProps<'svg'>) => <svg viewBox="0 0 10 10" {...p}><path d="M9" fill="currentColor" /></svg>,
  none: null,
};
`;
  const { svgs, said } = await drawn(`${table}
function Mark({ name, ...rest }: { name: keyof typeof icons } & ComponentProps<'svg'>) {
  const Drawing = icons[name] ?? icons.mark;
  return <Drawing width={12} height={12} {...rest} />;
}
export function App() { return <div className="flex-col"><Mark name="mark" className="text-[#112233]" /></div>; }
`);
  assert.deepEqual(said.filter((s) => !s.includes('TS2307')), []);
  assert.deepEqual(svgs().map(({ props }) => (props['style'] as Props)['color'] ?? props['color']), ['#112233']);
  // called as a function it cannot use a hook, so the classes are not looked up, and that is said
  const called = await drawn(`${table}
export function App({ many }: { many: string[] }) { return <div>{(many ?? []).map((one) => icons.mark({ className: one }))}</div>; }
`);
  assert.ok(called.said.some((s) => s.includes('This markup is in no component')), called.said.join('\n'));
});
