import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looked } from './looked.js';

/** Where styles are written, and values that only the app knows when it runs. */

const before = (code: string, first: string, second: string): boolean => code.indexOf(first) >= 0 && code.indexOf(first) < code.indexOf(second);

test('a style sheet stands at the end, and before markup that is made while the file loads', async () => {
  const { code } = await looked("export function Card() { return <div className=\"p-4\">a</div>; }\nexport const other = 1;\n");
  assert.ok(before(code, 'other = 1', 'StyleSheet.create'), code);

  const loaded = await looked("const steps = [{ id: 'a', icon: <div className=\"p-4\">a</div> }];\nexport function Steps() { return <div>{steps.map((s) => <div key={s.id}>{s.icon}</div>)}</div>; }\n");
  assert.ok(before(loaded.code, 'StyleSheet.create', 'const steps'), loaded.code);
});

test('a function that is kept for later does not move the sheet; one that runs while the file loads does', async () => {
  const kept = await looked("import { memo } from 'react';\nconst render = () => <div className=\"p-4\">a</div>;\nconst table = { cell: () => <div className=\"p-2\">b</div> };\nexport const Card = memo(function Card() { return <div className=\"p-3\">{render()}{table.cell()}</div>; });\n");
  assert.ok(before(kept.code, 'memo(function Card', 'StyleSheet.create'), kept.code);

  const mapped = await looked("const icons = ['a', 'b'].map((name) => <div key={name} className=\"p-4\">{name}</div>);\nexport function Icons() { return <div>{icons}</div>; }\n");
  assert.ok(before(mapped.code, 'StyleSheet.create', 'const icons'), mapped.code);

  const called = await looked("function make(name: string) { return <div className=\"p-4\">{name}</div>; }\nconst first = make('a');\nexport function One() { return <div>{first}</div>; }\n");
  assert.ok(before(called.code, 'StyleSheet.create', 'const first'), called.code);
});

test('a class of a CSS module has what it composes, from its own file, from another and from the page', async () => {
  const css = '.day { width: 40px; height: 40px }\n.month { display: flex }\n.today { composes: day; background-color: red }\n.marked { composes: today; composes: badge from "./badge.module.css"; opacity: 0.5 }';
  const source = "import styles from './month.module.css';\nexport function Month() { return <div className={styles.month}><b className={styles.today} /><b className={styles.marked} /><b className={styles.day} /></div>; }\n";
  const { style, diagnostics } = await looked(source, { 'month.module.css': css, 'badge.module.css': '.badge { border-radius: 6px }' });
  const day = { flexShrink: 1, width: 40, height: 40, boxSizing: 'content-box' };
  assert.deepEqual(style('strong'), { ...day, backgroundColor: '#ff0000' });
  assert.deepEqual(style('strong2'), { ...day, backgroundColor: '#ff0000', borderRadius: 6, opacity: 0.5 });
  assert.deepEqual(style('strong3'), day);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('two classes that compose each other end, and a sheet that is not there is said', async () => {
  const { style } = await looked("import styles from './a.module.css';\nexport function A() { return <div className={styles.one} />; }\n", { 'a.module.css': '.one { composes: two; width: 10px }\n.two { composes: one; height: 20px }' });
  assert.deepEqual(style('a'), { width: 10, height: 20, boxSizing: 'content-box' });
  const lost = await looked("import styles from './a.module.css';\nexport const A = () => <p className={styles.one}>1</p>;\n", { 'a.module.css': '.one { composes: two from "./gone.module.css"; width: 10px }' });
  assert.ok(lost.diagnostics.some((d) => /a\.module\.css: \.one composes classes from \.\/gone\.module\.css, which is not there/.test(d.message)), JSON.stringify(lost.diagnostics));
});

test('a border without a colour has the colour of its own text, or of the text around the component', async () => {
  // the component says the colour itself: nothing to ask, and nothing to say
  const own = await looked('export function Card() { return <div className="border text-red-500"><p>a</p></div>; }\n');
  assert.match(own.code, /borderColor: '#/);
  assert.deepEqual(own.diagnostics.filter((d) => d.severity !== 'info'), []);

  const around = await looked('function Line() { return <div className="border p-2"><p>a</p></div>; }\nexport function Page() { return <section className="text-red-500"><Line /></section>; }\n');
  assert.match(around.code, /const around = useTextStyle\(\);/);
  assert.match(around.code, /borderColor: around\.color/);
  assert.deepEqual(around.diagnostics.filter((d) => d.severity !== 'info'), []);

  // a component between the box and its own component decides: it is asked right there, where the box is drawn
  const between = await looked("import type { ReactNode } from 'react';\nfunction Red({ children }: { children: ReactNode }) { return <section className=\"text-red-500\">{children}</section>; }\nexport function Page() { return <Red><div className=\"border p-2\"><p>a</p></div></Red>; }\n");
  assert.match(between.code, /<AskText>\s*\{\(?around\)? =>\s*<View style=\{\[styles\.\w+, \{\s*borderColor: around\.color\s*\}\]\}/);
  assert.deepEqual(between.diagnostics.filter((d) => d.severity !== 'info'), []);
});

test('a line break that is hidden breaks no line, at the widths it is hidden at', async () => {
  const wide = await looked('export function A() { return <p>Now. <br className="hidden sm:inline" />\n Later.</p>; }\n');
  assert.match(wide.code, />Now\.\{width < 640 \? ' ' : '\\n'\}Later\.</);
  const never = await looked('export function A() { return <p>Now. <br className="hidden" /> Later.</p>; }\n');
  assert.match(never.code, />Now\. Later\.</);
  const plain = await looked('export function A() { return <p>Now. <br /> Later.</p>; }\n');
  assert.match(plain.code, />Now\.\{'\\n'\}Later\.</);
});

test('words in a sentence that are hidden at a width are not there, with one of the spaces around them', async () => {
  const at = async (classes: string): Promise<string> => (await looked(`export function A() { return <p>Now <span className="${classes}">or never</span> later.</p>; }\n`)).code.replace(/\s*\n\s*/g, ' ');
  assert.match(await at('hidden sm:inline'), />Now\{width >= 640 && <>\{' '\}<Text>or never<\/Text><\/>\} later\.</);
  assert.match(await at('sm:hidden'), />Now\{width < 640 && <>\{' '\}<Text>or never<\/Text><\/>\} later\.</);
  assert.match(await at('hidden'), />Now later\.</);
  assert.match(await at('font-normal'), />Now <Text>or never<\/Text> later\.</);
});

test('the margin of words in a sentence is an empty box beside them; words that stand alone keep it', async () => {
  const at = async (markup: string): Promise<string> => (await looked(`export function A({ was, tags }: { was?: string; tags: string[] }) { return ${markup}; }\n`)).code.replace(/\s*\n\s*/g, ' ');
  const plain = await at('<p>$64 <s className="ml-1.5 mr-1">$80</s> now</p>');
  assert.match(plain, />\$64 <View style=\{styles\.textGap\} \/><Text style=\{styles\.text\}>\$80<\/Text><View style=\{styles\.textGap2\} \/> now</);
  assert.match(plain, /textGap: \{ width: 6 \}, .*textGap2: \{ width: 4 \}/);
  assert.match(await at('<p>$64{was && <s className="ml-1.5">{was}</s>}</p>'), /\{was && <><View style=\{styles\.textGap\} \/><Text style=\{styles\.text\}>\{was\}<\/Text><\/>\}/);
  assert.match(await at('<p>Tags{tags.map((tag) => <b key={tag} className="ml-1">{tag}</b>)}</p>'), /<Text key=\{tag\} style=\{styles\.\w+\}><View style=\{styles\.\w+Gap\} \/>\{tag\}<\/Text>/);
  assert.doesNotMatch(await at('<div className="flex"><b className="ml-1">a</b></div>'), /Gap/);
});

test('a quotation has the marks a browser puts around it, single ones inside another', async () => {
  const { code } = await looked('export function A() { return <p>She said <q>he said <q>no</q></q>.</p>; }\n');
  assert.match(code, />She said <Text><Text>\u201c<\/Text>he said <Text><Text>\u2018<\/Text>no<Text>\u2019<\/Text><\/Text><Text>\u201d<\/Text><\/Text>\.</);
});

test('an icon turns, a size that follows a value moves, and the colour a drawing takes from a box is said to change at once', async () => {
  const { code, diagnostics } = await looked(`import { ChevronDown, Loader } from 'lucide-react';
const WIDE = 40;
export const Wait = () => <Loader className="size-4 animate-spin" />;
export const Arrow = ({ open }: { open: boolean }) => <ChevronDown className={open ? 'transition-transform rotate-180' : 'transition-transform'} />;
export const Star = ({ on }: { on: boolean }) => <button className={on ? 'transition-colors text-red-500' : 'transition-colors text-blue-500'}><svg viewBox="0 0 1 1"><path stroke="currentColor" d="M0 0" /></svg></button>;
export const Bar = ({ done }: { done: number }) => <div className="h-2 transition-[width]" style={{ width: \`\${done}%\` }}><hr/></div>;
export const Fixed = () => <div className="transition-[width]" style={{ width: WIDE, opacity: WIDE / 80 }}><hr/></div>;
export const Sized = ({ size }: { size: 'sm' | 'md' | 'lg' }) => { const sizes = { sm: 'size-3', md: 'size-4', lg: 'size-6' }; return <ChevronDown className={\`transition-[width] \${sizes[size]}\`} />; };
`);
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-still').map((d) => `${d.line} ${d.message}`), [
    '5 The colour of an icon changes at once where the web fades it: the words and boxes around it do fade.',
  ]);
  assert.match(code, /<MovingSvg as=\{Loader\} size=\{16\} style=\{moves\.\w+\} \/>/);
  assert.match(code, /<MovingSvg as=\{ChevronDown\} style=\{\[moves\.\w+, open && styles\.\w+, moves\.\w+\]\} \/>/);
  assert.match(code, /width: `\$\{done\}%`,?\s*\},?\s*moves\.bar/);
  // what never changes while it is on screen needs nothing that moves
  assert.match(code, /export const Fixed[^]*?<View\s/);
  assert.match(code, /export const Sized[^]*?<ChevronDown size=/);
});

test('what stands still is said also of the parts of a library, and the words of a button that is handed them fade', async () => {
  const { diagnostics, code } = await looked(`import type { ReactNode } from 'react';
import * as Switch from '@radix-ui/react-switch';
import * as Dialog from '@radix-ui/react-dialog';
export const Toggle = () => <Switch.Root className="h-6 w-10 transition-colors data-[state=checked]:bg-black">
  <Switch.Thumb className="size-4 transition-transform data-[state=checked]:translate-x-4" /></Switch.Root>;
export const Quiet = () => <Switch.Root className="h-6 w-10 data-[state=checked]:bg-black"><Switch.Thumb className="size-4 transition-transform" /></Switch.Root>;
export const Panel = ({ children }: { children: ReactNode }) => <Dialog.Root><Dialog.Portal><Dialog.Overlay className="backdrop-blur-sm" />
  <Dialog.Content className="data-[state=open]:animate-pulse">{children}</Dialog.Content></Dialog.Portal></Dialog.Root>;
export const Press = ({ on, ...props }: { on: boolean; children: ReactNode }) => <button className={on ? 'p-2 transition-colors text-red-500' : 'p-2 transition-colors text-blue-500'} {...props} />;
`);
  // lines 4 and 5 are not among them: a switch plays its own transitions (motion-parts.test.ts)
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-still').map((d) => `${d.line} ${d.message.replace(/:(?= (?:background|transform|what|the element|color)).*/, '')}`), [
    '7 backdrop-blur-sm (backdrop-filter)',
  ]);
  // what a part plays while it is open does play
  assert.match(code, /<Dialog\.Content style=\{\(\{\s*open\s*\}\) => open && moves\.\w+\} moving=/);
  assert.match(code, /textStyle=\{\[[^\]]*moves\.\w+[^\]]*\]\}[^>]*wordsAs=\{Animated\.Text\}|wordsAs=\{Animated\.Text\}[^>]*textStyle/);
  // the switch is handed what plays its transitions; the one whose thumb goes nowhere needs nothing
  const [moving = '', quiet = ''] = code.split('export const ').filter((part) => /^(?:Toggle|Quiet)\b/.test(part));
  assert.deepEqual([moving, quiet].map((part) => part.split('moving={MOVING}').length - 1), [2, 0], code);
  // that it is open can be asked where the style is written
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-state'), []);
});

test('an element in the `render` of a part stands where the part does, and moves for it', async () => {
  const css = `.head th > * { transition: opacity 140ms linear, visibility 0s linear 140ms; }
.head[data-busy] th > * { opacity: 0; visibility: hidden; }
.sort { padding: 2px; transition: color 90ms linear; }
.kind select { color: #888; transition: color 150ms linear; }
.kind[data-on] select { color: #111; }`;
  const { code, diagnostics } = await looked(`import { createParts } from '@ui-sdk/react/primitive';
import './page.css';
declare const behaviour: never;
const Parts = createParts(behaviour, { Root: 'div', Sort: 'button' } as never) as Record<'Root' | 'Sort', (props: { value?: string; render: React.ReactElement }) => React.ReactNode>;
export function Head({ busy }: { busy: boolean }) {
  return <Parts.Root render={<table><thead className="head" data-busy={busy || undefined}><tr>{['a', 'b'].map((c) => {
    const k = c + c;
    return <th key={k}><Parts.Sort value={k} render={<button className="sort"><b>{k}</b></button>} /></th>;
  })}</tr></thead></table>} />;
}
export function Kind({ on, set }: { on: boolean; set: (to: string) => void }) {
  return <span className="kind" data-on={on || undefined}><select value="a" onChange={(e) => set(e.target.value)}><option value="a">A</option></select></span>;
}
`, { 'page.css': css });
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-still').map((d) => d.message), []);
  // the rule of the cell's child is the one that holds for the button: its opacity, in 140 ms
  assert.match(code, /transitionProperty: '?\[?'?opacity/);
  assert.match(code, /transitionDuration: (?:'140ms'|140)/);
  assert.match(code, /<Select.*wordsAs=\{Animated\.Text\}/);
});

test('what is only there to be pressed is pressed: the link of a card over all of the card, and room around a small button', async () => {
  const { code, style, diagnostics } = await looked(`export function App() { return <div>
  <article className="relative p-4"><h3><a href="/a" className="after:absolute after:inset-0">First</a></h3><p>Text</p></article>
  <button onClick={() => alert('x')} className="relative p-2 before:absolute before:-inset-3">Small</button>
  <button onClick={() => alert('x')} className="relative p-2 before:absolute before:inset-0">Same</button>
</div>; }`);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  const inside = (word: string): string => new RegExp(`<Pressable(?:(?!<Pressable)[\\s\\S])*?>${word}<[\\s\\S]*?</Pressable>`).exec(code.replace(/>\s+/g, '>').replace(/\s+</g, '<'))?.[0] ?? '';
  const names = (word: string): string[] => [...inside(word).matchAll(/styles\.(\w+)/g)].map(([, name = '']) => name);
  // the box of the link is placed in the card, so nothing between the two holds it
  const [link = '', , over = ''] = names('First');
  assert.deepEqual([style(link).position, style(over)], ['static', { position: 'absolute', inset: 0 }]);
  assert.deepEqual(style(names('Small').at(-1) ?? ''), { position: 'absolute', inset: -12 });
  assert.equal(inside('Same').includes('<View'), false);
});
