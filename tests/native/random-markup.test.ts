import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, type NativeElement } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/**
 * Markup nobody wrote: words, tags, components, conditions and lists put into each other by chance. React says what the page
 * shows; the phone has to show the same words in the same order, with a space only where the page has one, never two of
 * them in a line that stand apart there, and as many controls. The same seed always gives the same components.
 */

const CLASSES = ['', '', '', 'flex', 'flex gap-2', 'flex flex-col', 'grid grid-cols-2', 'p-4', 'relative', 'text-sm text-red-500', 'flex items-center justify-between', 'space-y-2', 'text-center', 'inline-flex items-center', 'truncate', 'block'];

const HEAD = `import { memo, useEffect, useState, type ReactNode } from 'react';
const LIST = ['xa', 'xb'];
function Quiet() { useEffect(() => {}, []); return null; }
function Badge({ children }: { children: ReactNode }) { return <span className="rounded bg-gray-100 px-2">{children}</span>; }
function Card({ title, children }: { title: ReactNode; children?: ReactNode }) { return <div className="rounded border p-4"><h3>{title}</h3>{children}</div>; }
function Row({ children }: { children: ReactNode }) { return <div className="flex gap-2">{children}</div>; }
function Wrap({ children }: { children: ReactNode }) { return <>{children}</>; }
const Memo = memo(function Memo({ label }: { label: string }) { return <em>{label}</em>; });
const say = (text: string) => <u>{text}</u>;
`;

/** Components of random markup, each with a button that turns `on`. */
function written(seed: number, count: number): string {
  let state = seed;
  const chance = (): number => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = <T>(all: readonly T[]): T => all[Math.floor(chance() * all.length)] as T;
  const some = (most: number, make: () => string, between: () => string): string => {
    let all = make();
    for (let left = Math.floor(chance() * most); left > 0; left--) all += between() + make();
    return all;
  };
  let last = 0;
  const word = (): string => `w${++last}w`;
  const look = (): string => {
    const classes = pick(CLASSES);
    return classes && ` className="${classes}"`;
  };

  const plain = [word, word, () => `{\`${word()}\`}`, () => `{say('${word()}')}`, () => '{count}', () => '{note}', () => `<Memo label="${word()}" />`, () => `{on || '${word()}'}`];
  const phrase = (depth: number): string =>
    pick([
      ...plain,
      ...(depth > 0
        ? [
            () => `<b>${phrases(depth - 1)}</b>`,
            () => `<span${look()}>${phrases(depth - 1)}</span>`,
            () => `<Badge>${phrases(depth - 1)}</Badge>`,
            () => `<>${phrases(depth - 1)}</>`,
            () => `<button${look()}>${word()} <i>${word()}</i></button>`,
            () => `<a href="/x"${look()}>${word()}</a>`,
            () => `{on && <b>${word()}</b>}`,
            () => `{on ? <span${look()}>${phrases(0)}</span> : '${word()}'}`,
            () => `{on ? <button>${word()}</button> : null}`,
            () => `<input aria-label="${word()}" />`,
            () => `<label${look()}>${word()}</label>`,
            () => `{[<b key="1">${word()}</b>, '${word()}']}`,
            () => '<br />',
            () => '<Quiet />',
          ]
        : []),
    ])();
  const phrases = (depth: number): string => some(3, () => phrase(depth), () => pick(['\n', ' ', '', "{' '}"]));

  const block = (depth: number): string =>
    pick([
      () => `<p${look()}>${phrases(1)}</p>`,
      () => `<div${look()}>${phrases(1)}</div>`,
      ...(depth > 0
        ? [
            () => `<div${look()}>${blocks(depth - 1)}</div>`,
            () => `<div${look()}>${blocks(depth - 1)}</div>`,
            () => `<ul${look()}><li${look()}>${phrases(1)}</li><li>${blocks(depth - 1)}</li></ul>`,
            () => `<Card title={<>${phrases(0)}</>}>${blocks(depth - 1)}</Card>`,
            () => `<Row>${phrases(1)}</Row>`,
            () => `<Wrap>${blocks(depth - 1)}</Wrap>`,
            () => `<h2${look()}>${phrases(1)}</h2>`,
            () => `<div${look()}>{LIST.map((item) => <span key={item}${look()}>{item} ${word()}</span>)}</div>`,
            () => `{LIST.map((item, i) => { if (i === 1 && !on) return null; return <div key={item}${look()}>${phrases(1)}</div>; })}`,
            () => `<blockquote${look()}>${phrases(1)}<footer>${phrases(1)}</footer></blockquote>`,
          ]
        : []),
    ])();
  const single = (markup: string): string => (markup.startsWith('{') ? `<>${markup}</>` : markup);
  const mixed = (depth: number): string =>
    pick([() => block(depth), () => block(depth), () => block(depth), () => phrase(1), () => `{on && ${single(block(depth - 1))}}`, () => `{on ? ${single(block(depth - 1))} : ${single(block(depth - 1))}}`])();
  const blocks = (depth: number): string => some(4, () => mixed(depth), () => '\n');

  const component = (_: unknown, i: number): string => `export function C${i}({ start = false }: { start?: boolean }) {
  const [on, setOn] = useState(start);
  const count = on ? 2 : 0;
  const note = on ? <b>w998w</b> : 'w999w';
  return <main><button onClick={() => setOn(!on)}>turn</button>
${blocks(3)}
</main>;
}`;
  return `${HEAD}${Array.from({ length: count }, component).join('\n')}\n`;
}

/** What is told of a page and of a phone: the words in their order, those that stand in one line with whether a space is between them, and the controls. */
interface Told {
  words: string[];
  beside: Map<string, boolean>;
  buttons: number;
  fields: number;
}

const WORD = /w\d+w|x[ab]/g;
function told(lines: string, buttons: number, fields: number): Told {
  const words: string[] = lines.match(WORD) ?? [];
  // of a word that is there several times it cannot be said which one is meant
  const isOne = (word = ''): boolean => words.indexOf(word) === words.lastIndexOf(word);
  const pairs = [...lines.matchAll(/(w\d+w|x[ab])(\s*)(?=(w\d+w|x[ab]))/g)].filter(([, one, , next]) => isOne(one) && isOne(next));
  return { words, beside: new Map(pairs.map(([, one, space, next]) => [`${one} ${next}`, !!space])), buttons, fields };
}

const BLOCK = /<\/?(?:div|p|ul|li|h2|h3|main|br|input|blockquote|footer)\b[^>]*>/g;
/** a box of its own in a line is no break of it */
const INLINE_BOX = /<(div|p|ul|li|h2|blockquote) class="inline-[^>]*>([^]*?)<\/\1>/g;
const ofPage = (html: string): Told => told(html.replace(INLINE_BOX, '$2').replace(BLOCK, '|').replace(/<[^>]*>/g, ''), html.match(/<button/g)?.length ?? 0, html.match(/<input/g)?.length ?? 0);

function ofPhone(tree: NativeElement[]): Told {
  const counts = { button: 0, textbox: 0 };
  const lines = (one: NativeElement | string, inText = false): string => {
    if (typeof one === 'string') return one.replaceAll('\n', '|');
    if (one.role === 'button' || one.role === 'textbox') counts[one.role]++;
    const isText = one.type === 'Text';
    const inside = one.children.map((child) => lines(child, isText)).join('');
    return isText && inText ? inside : `|${inside}|`;
  };
  return told(tree.map((one) => lines(one)).join(''), counts.button, counts.textbox);
}

function differences(page: Told, phone: Told): string[] {
  const all = page.words.join(' ') === phone.words.join(' ') ? [] : [`page: ${page.words.join(' ')}`, `phone: ${phone.words.join(' ')}`];
  for (const [pair, space] of phone.beside) {
    if (!page.beside.has(pair)) all.push(`${pair}: in one line, and apart on the page`);
    else if (page.beside.get(pair) !== space) all.push(`${pair}: ${space ? 'a space that the page has not' : 'without the space of the page'}`);
  }
  if (page.buttons !== phone.buttons) all.push(`${page.buttons} buttons on the page, ${phone.buttons} on the phone`);
  if (page.fields !== phone.fields) all.push(`${page.fields} fields on the page, ${phone.fields} on the phone`);
  return all;
}

const COUNT = 16;
for (const seed of [1, 2, 3]) {
  test(`a phone shows what the page shows, whatever is put into what (seed ${seed})`, needsKit, async () => {
    const source = written(seed, COUNT);
    const module = { exports: {} as Record<string, FunctionComponent<{ start: boolean }>> };
    new Function('module', 'exports', 'require', transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code)(module, module.exports, createRequire(import.meta.url));
    const { files } = await toNative({ 'App.tsx': source }, 'App.tsx', { webViews: false });
    const wrong: string[] = [];
    for (const name of Object.keys(module.exports)) {
      const markup = (start: boolean): Told => ofPage(renderToStaticMarkup(createElement(module.exports[name]!, { start })));
      const screen = await render(files, { entry: 'App.tsx', component: name });
      const note = (on: boolean): void => void wrong.push(...differences(markup(on), ofPhone(screen.tree())).map((one) => `${name}, ${on ? 'on' : 'off'}: ${one}`));
      note(false);
      await screen.press('turn');
      note(true);
      await screen.unmount();
    }
    assert.deepEqual(wrong, []);
  });
}
