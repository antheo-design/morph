import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { NOT_ON_A_PHONE, ON_EVERY_NODE } from '../../src/targets/native/elements/nodes.js';
import { loadNativeHelper } from '../native-helpers.js';
import { converted } from './converted.js';

test('every member a browser gives an element is known: a phone has it, or it is reported', () => {
  // the DOM's own types, as TypeScript ships them
  const program = ts.createProgram(['none.ts'], { lib: ['lib.dom.d.ts', 'lib.es2022.d.ts'], types: [] }, ts.createCompilerHost({}));
  const checker = program.getTypeChecker();
  const symbol = checker.resolveName('HTMLElement', undefined, ts.SymbolFlags.Interface, false);
  assert.ok(symbol);
  const members = checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol)).map((p) => p.name);
  assert.ok(members.length > 200, `${members.length} members read`);
  const unknown = members.filter((name) => !/^(?:on[a-z]|aria[A-Z]|[A-Z_]+$)/.test(name) && !ON_EVERY_NODE.has(name) && !NOT_ON_A_PHONE.has(name));
  assert.deepEqual(unknown, []);
  assert.deepEqual([...ON_EVERY_NODE].filter((name) => NOT_ON_A_PHONE.has(name)), []);
});

test('an element can be measured and focused as before; what it cannot do is left out and said', async () => {
  const c = await converted(`
import { useEffect, useRef, useState } from 'react';
export function A() {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width + el.offsetTop);
    el.style.color = 'red';
    el.classList.add('on');
    el.focus({ preventScroll: true });
  }, []);
  return <div ref={box}>{width}</div>;
}`);
  c.does('A', `
  const box = useRef<HostInstance>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width + el.offsetTop);
    write(el, 'color', [1]);
    el.focus();
  }, []);`);
  assert.deepEqual(c.said('native-node'), ['error 11']);
});

test('an effect that only wrote to the page goes with what it wrote, and with what only it used', async () => {
  const c = await converted(`
import { useEffect, useRef } from 'react';
export function A({ zoom, tone }: { zoom: (by: number) => void; tone: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => zoom(e.deltaY);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoom]);
  useEffect(() => {
    if (box.current) box.current.dataset.tone = tone;
  }, [tone]);
  return <div ref={box}><hr/></div>;
}`);
  c.does('A', 'const box = useRef<HostInstance>(null);');
  // nobody turns a wheel on a phone, and nothing looks at the attribute: nothing is lost with either
  assert.deepEqual(c.said('native-node').sort(), ['info 10', 'info 13', 'info 9']);
});

test('a question about the document that is only known when it runs has the answer of an empty one, with its type, and what hung on it goes', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ go, where, name }: { go: (what: unknown) => void; where: string; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => {
    const el = box.current!;
    if (el.matches(where)) return;
    if (!el.hasAttribute(name)) go('none');
    go(el.getAttribute(name) ?? 'id');
    go(Array.from(el.querySelectorAll(where)).length);
    go(el.querySelector<HTMLInputElement>(where)?.value);
  };
  return <div ref={box} onClick={run}><hr/></div>;
}`);
  c.does('A', `
  const box = useRef<HostInstance>(null);
  const run = () => {
    go('none');
    go('id');
    go(Array.from([] as HostInstance[]).length);
    go(undefined);
  };`);
  assert.deepEqual(c.said('native-node'), ['error 7', 'error 8', 'error 9', 'error 10', 'error 11']);
});

test('a card that asks whether a click was on a control inside it still asks', async () => {
  const c = await converted(`
export function A({ open }: { open: () => void }) {
  return <div onClick={(e) => { if ((e.target as HTMLElement).closest('button, a')) return; open(); }}><button type="button">Star</button></div>;
}
export function B({ open }: { open: () => void }) {
  return <div onClick={(e) => { if ((e.target as HTMLElement).closest('.row')) return; open(); }}><hr/></div>;
}`);
  c.is('A', '<Pressable {...pressArea((e) => { if (e.target !== e.currentTarget) return; open(); })}><Pressable role="button" onPress={press(null)}><Text>Star</Text></Pressable></Pressable>');
  // a class is asked of the elements that remember theirs, and none of these has it
  c.is('B', "<Pressable onPress={press((e) => { if (nativeClosest(e.target, '.row')) return; open(); })}><View role=\"separator\"/></Pressable>");
  assert.deepEqual(c.said('native-node'), []);
});

test('a handler reads its own element\'s attributes from where they are written', async () => {
  const c = await converted(`
export function A({ items, pick }: { items: { id: number; name: string }[]; pick: (id?: string) => void }) {
  return <div>{items.map((item) => <button key={item.id} type="button" data-item-id={item.id} value={item.name} onClick={(e) => { pick(e.currentTarget.dataset.itemId!); pick(e.currentTarget.value); }}>Pick</button>)}</div>;
}
export function B({ pick, ...rest }: { pick: (id?: string) => void }) {
  return <button type="button" data-id="a" {...rest} onClick={(e) => pick(e.currentTarget.dataset.id)}>Pick</button>;
}`);
  assert.match(c.code, /pick\(String\(item\.id\)\);\s+pick\(item\.name\);/);
  // what is spread after it may be another value, and is the one that counts
  assert.match(c.code, /function B[\s\S]*'data-id': 'a',\s+\.\.\.rest,?\s+\}\}[\s\S]*pick\(readData\(e\.currentTarget, 'id'\)\)/);
  assert.deepEqual(c.said('native-node'), []);
});

test('a textarea whose code keeps it as tall as its text grows by itself', async () => {
  const c = await converted(`
import { useLayoutEffect, useRef } from 'react';
export function A({ value }: { value: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = \`\${Math.min(el.scrollHeight, 200)}px\`;
  }, [value]);
  return <textarea ref={field} value={value} readOnly />;
}
export function B({ tall }: { tall: number }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (field.current) field.current.style.height = \`\${tall}px\`; });
  return <textarea ref={field} />;
}`);
  c.does('A', 'const field = useRef<FieldElement>(null);');
  c.is('A', '<TextField ref={field} value={value} readOnly multiline grows={200}/>');
  // a height that is not its text's is a style like any other
  c.is('B', "<Handed of={field}>{(fieldHand) => <TextField ref={field} style={{ ...(fieldHand.at('height') === 1 ? { height: `${fieldHand.value('height', 0)}px` } : {}) }} multiline/>}</Handed>");
  assert.deepEqual(c.said('native-node'), []);
});

test('buttons are clicked and pictures asked for their size by code where the file does so', async () => {
  const c = await converted(`
import { useEffect, useRef } from 'react';
export function A() {
  const go = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { go.current?.click(); box.current?.click(); }, []);
  return <div ref={box}><button ref={go} type="button">Go</button><button type="button">Stay</button></div>;
}
export function B({ done }: { done: (ratio: number) => void }) {
  return <img src="https://a.dev/a.png" alt="" width={4} height={3} onLoad={(e) => done(e.currentTarget.naturalWidth)} />;
}`);
  c.does('A', `
  const go = useRef<ButtonElement>(null);
  const box = useRef<HostInstance>(null);
  useEffect(() => { go.current?.click(); nativeClick(box.current); }, []);`);
  c.is('A', '<Known tag="div"><View ref={box}><Button ref={go} type="button">Go</Button><Pressable role="button"><Text>Stay</Text></Pressable></View></Known>');
  c.is('B', '<Picture src="https://a.dev/a.png" alt="" width={4} height={3} onLoad={(e) => done(e.currentTarget.naturalWidth)}/>');
  assert.deepEqual(c.said('native-node'), []);
});

test('classes a phone does not know are not asked for', async () => {
  const c = await converted(`
export function A({ go }: { go: () => void }) {
  return <div onKeyDown={(e) => { if (e.target instanceof HTMLInputElement) return; if (e.target instanceof HTMLImageElement) return; if (e.target instanceof HTMLElement) go(); }}><input /></div>;
}`);
  assert.match(c.code, /if \(isField\(e\.target, 'input'\)\) return;\s+if \(e\.target instanceof HTMLElement\) go\(\);/);
  assert.deepEqual(c.said('native-node'), ['warning 3']);
});

test('an animation nobody makes is over at once, so that code waiting for its end goes on', async () => {
  const { EndedAnimation } = await loadNativeHelper<{ EndedAnimation: new () => { finished: Promise<unknown>; playState: string; onfinish: (() => void) | null } }>('element-animation');
  const animation = new EndedAnimation();
  const heard: string[] = [];
  animation.onfinish = () => heard.push('first');
  animation.onfinish = () => heard.push('second');
  assert.equal(await animation.finished, animation);
  await Promise.resolve();
  // only the last handler given is the handler, as with any `on…` of the browser
  assert.deepEqual([animation.playState, heard], ['finished', ['second']]);
});

test('what is asked of an element that may be missing does not stop the app', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ gone, away }: { gone: () => void; away: (x: HTMLElement | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const leave = (e: React.FocusEvent) => {
    if (!box.current?.contains(e.relatedTarget as Node | null)) gone();
    away(box.current!.parentElement);
    away(e.currentTarget.closest<HTMLInputElement>('input'));
    if (box.current?.parentElement?.clientWidth) gone();
  };
  return <div ref={box} onBlur={leave}><input /></div>;
}
export function B({ total }: { total: number }) {
  const box = useRef<HTMLDivElement>(null);
  let words = 'none';
  words += total;
  if (box.current) box.current.title = words;
  return <div ref={box}><hr/></div>;
}`);
  c.does('A', `
  const box = useRef<HostInstance>(null);
  const leave = (e: NativeFocusEvent) => {
    if (!(!!e.relatedTarget && box.current?.contains(e.relatedTarget))) gone();
    away(box.current!.parentElement as HostInstance | null);
    away(nativeClosest<FieldElement>(e.currentTarget, 'input'));
    if (box.current?.parentElement?.clientWidth) gone();
  };`);
  // the words were only for the title, but something still adds to them
  c.does('B', "const box = useRef<HostInstance>(null); let words = 'none'; words += total;");
});

test('what stood in a branch is settled as well once the branch is taken', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ after, mark }: { after: (x: HTMLElement) => void; mark: string }) {
  const box = useRef<HTMLDivElement>(null);
  const show = () => {
    const el = box.current!;
    if (!el.matches(':popover-open')) el.showPopover?.();
    if (el.hasAttribute(mark)) after(el);
    let root: HTMLElement = el;
    while (root.parentElement) root = root.parentElement;
    after(root);
  };
  return <div ref={box} onClick={show}><hr/></div>;
}`);
  c.does('A', `
  const box = useRef<HostInstance>(null);
  const show = () => {
    const el = box.current!;
    let root: HostInstance = el;
    while (root.parentElement) root = root.parentElement as HostInstance;
    after(root);
  };`);
  assert.deepEqual(c.said('native-node'), ['error 7', 'error 8', 'error 7']);
});
