/**
 * Svelte, an object of React DOM props spread onto an element (src/targets/svelte/dom-spread). Svelte's spread takes
 * the DOM's names: `onPointerDown` would listen to an event named "PointerDown", `className` would become an attribute
 * named "classname", a style object would print "[object Object]", and an SVG element keeps `strokeWidth` as written.
 * An object written at the spread gets the DOM's names; any other object (a hook's result, a function's result, a
 * local or module constant, a prop) is renamed when it arrives, by the file's `domProps` helper; the component's own
 * rest, which its callers pass with the DOM's names, is spread as it is (on SVG it is renamed too). Every file passes
 * the real Svelte compiler and the strict type check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const svelteOf = async (source: string) => {
  const p = tempProject({ 'Box.tsx': source });
  try {
    const r = await compile(p.file('Box.tsx'), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assertAllCompile('svelte', tr.files);
    return tr;
  } finally {
    p.remove();
  }
};

const main = (tr: { files: { path: string; contents: string }[] }): string => tr.files.find((f) => f.path.endsWith('Box.svelte'))?.contents ?? '';
const said = (tr: { diagnostics: { code: string; severity: string; message: string }[] }): string =>
  tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`).join('\n');

test('svelte dom spread: a hook result, a function result, a local and a module constant are renamed when they arrive', async () => {
  const tr = await svelteOf(`import { useCallback, useState } from 'react';
const ROW = { className: 'row', title: 'row' };
function useToggle() {
  const [on, setOn] = useState(false);
  const flip = useCallback(() => setOn((v) => !v), []);
  return { on, handlers: { onPointerDown: flip, className: on ? 'chip on' : 'chip' } };
}
export function Box() {
  const t = useToggle();
  const [n, setN] = useState(0);
  const target = (by: number) => ({ onClick: () => setN(n + by), className: 'cell' });
  const drop = { onMouseUp: () => setN(0), htmlFor: 'x' };
  return (
    <div>
      <div {...t.handlers}>{String(t.on)}</div>
      <button type="button" {...target(1)}>{n}</button>
      <label {...drop}>zone</label>
      <p {...ROW}>row</p>
    </div>
  );
}
`);
  assert.equal(tr.status, 'clean', said(tr));
  const out = main(tr);
  for (const site of ['{...domProps(t.handlers)}', '{...domProps(target(1))}', '{...domProps(drop)}', '{...domProps(ROW)}']) assert.ok(out.includes(site), site);
  assert.match(out, /function domProps\(props: object \| null \| undefined, change = 'change'\): Record<string, unknown>/);
  assert.match(out, /className: 'class'/);
  // an HTML element's case is Svelte's own business: no SVG names in a file with no SVG spread
  assert.doesNotMatch(out, /strokeWidth: 'stroke-width'/);
  // the helper writes the style as a string
  assert.match(out, /function toStyleString\(/);
});

test('svelte dom spread: an object written at the spread gets the DOM names, a style object becomes a string', async () => {
  const tr = await svelteOf(`import { useState } from 'react';
export function Box() {
  const [n, setN] = useState(0);
  return (
    <div>
      <span {...(n > 1 ? { className: 'big', onDoubleClick: () => setN(0), style: { fontSize: n } } : { className: 'small', onFocus: () => setN(n + 1) })}>c</span>
      <button type="button" {...(n === 0 && { onClickCapture: () => setN(1), tabIndex: 0 })}>b</button>
    </div>
  );
}
`);
  assert.equal(tr.status, 'clean', said(tr));
  const out = main(tr).replace(/\s+/g, ' ');
  assert.match(out, /class: 'big', ondblclick: \(\) => n = 0, style: toStyleString\(\{ fontSize: n \}\)/);
  // React's onFocus bubbles: focusin
  assert.match(out, /class: 'small', onfocusin: /);
  assert.match(out, /onclickcapture: \(\) => n = 1, tabIndex: 0/);
  assert.doesNotMatch(out, /domProps/);
});

test("svelte dom spread: onChange in a spread listens to the field's event, React's own keys are left out with a warning", async () => {
  const tr = await svelteOf(`import { useRef, useState } from 'react';
export function Box({ field }: { field: { onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void } }) {
  const [v, setV] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div>
      <input {...field} />
      <textarea {...{ onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setV(e.target.value), ref }} />
      <select {...field} />
      {v}
    </div>
  );
}
`);
  const out = main(tr);
  // (the type says what is in the object, so each part is written as the attribute it is)
  assert.match(out, /<input oninput=\{field\.onChange\}/);
  assert.match(out, /<select onchange=\{field\.onChange\}/);
  // the handler reads the field as an onChange written on it does (typed through currentTarget)
  assert.match(out, /oninput: \(?e\)? => v = e\.currentTarget\.value/);
  assert.ok(!tr.diagnostics.some((d) => d.code === 'type-error'), said(tr));
  assert.ok(tr.diagnostics.some((d) => d.code === 'dom-spread' && d.severity === 'warning' && /carries ref/.test(d.message)), said(tr));
});

test('svelte dom spread: an object already DOM-named passes through untouched', async () => {
  const tr = await svelteOf(`import { useState } from 'react';
const NOTE = { role: 'note', 'aria-live': 'polite' } as const;
export function Box() {
  const [n, setN] = useState(0);
  return (
    <div>
      <button type="button" {...{ class: 'go', onclick: () => setN(n + 1), 'data-state': n ? 'on' : 'off', 'aria-pressed': n > 0 }}>{n}</button>
      <p {...NOTE}>note</p>
      <span {...(n ? { role: 'progressbar', 'aria-valuenow': n } : null)}>bar</span>
    </div>
  );
}
`);
  const out = main(tr).replace(/\s+/g, ' ');
  // a constant whose literal has only the element's own names is spread as it is
  assert.match(out, /<p \{\.\.\.NOTE\}>/);
  // a choice between an object and nothing is written as it is
  assert.match(out, /\{\.\.\.n \? \{ role: 'progressbar', 'aria-valuenow': n \} : null\}/);
  assert.match(out, /\{\.\.\.\{ class: 'go', onclick: \(\) => n = n \+ 1, 'data-state': n \? 'on' : 'off', 'aria-pressed': n > 0 \}\}/);
  assert.doesNotMatch(out, /domProps/);
});

test("svelte dom spread: a caller passes an element's attributes to such a component under the attribute's own name", async () => {
  const tr = await svelteOf(`import type { LabelHTMLAttributes, SVGProps } from 'react';
function Field({ text, ...rest }: LabelHTMLAttributes<HTMLLabelElement> & { text: string }) {
  return <label {...rest}>{text}</label>;
}
function Ring({ size, ...rest }: SVGProps<SVGSVGElement> & { size: number }) {
  return <svg width={size} height={size} {...rest}><circle cx={5} cy={5} r={4} /></svg>;
}
export function Box() {
  return (
    <div>
      <Field text="name" htmlFor="name-input" tabIndex={0} />
      <Ring size={10} stroke="red" strokeWidth={2} />
      <input id="name-input" />
    </div>
  );
}
`);
  assert.equal(tr.status, 'clean', said(tr));
  const out = main(tr);
  // the attributes reach the label through the rest, under the names the label takes
  assert.match(out, /<Field text="name" for="name-input" tabindex=\{0\}/);
  assert.match(out, /<Ring size=\{10\} stroke="red" stroke-width=\{2\}/);
});

test("svelte dom spread: the component's own rest is spread as it is, on SVG it gets SVG's names", async () => {
  const tr = await svelteOf(`import type { HTMLAttributes, SVGProps } from 'react';
export function Box({ label, ...rest }: HTMLAttributes<HTMLDivElement> & { label: string }) {
  return <div {...rest}>{label}</div>;
}
export function Mark({ size, ...rest }: SVGProps<SVGSVGElement> & { size: number }) {
  return <svg width={size} height={size} {...rest}><circle cx={5} cy={5} r={4} /></svg>;
}
`);
  assert.equal(tr.status, 'clean', said(tr));
  const box = main(tr);
  assert.match(box, /<div \{\.\.\.rest\}>/);
  assert.doesNotMatch(box, /domProps/);
  const mark = tr.files.find((f) => f.path.endsWith('Mark.svelte'))?.contents ?? '';
  assert.match(mark, /\{\.\.\.domProps\(rest\)\}/);
  assert.match(mark, /strokeWidth: 'stroke-width'/);
});
