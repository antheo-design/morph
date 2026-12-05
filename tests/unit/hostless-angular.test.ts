/**
 * M5: hostless Angular child components (the plain host form, targets/angular/host-form.ts plainHostFor) and React's
 * text nodes beside an expression. Pins what the output says:
 *   - a component whose one root element has a static HTML tag is selected on that element (`li[uiRow]`), its root's
 *     attributes, classes and listeners are host bindings, its children the template, and every caller writes
 *     `<li uiRow …>` with every value bound to an input (no static attribute that would also be the element's own); a
 *     prop the child does not take is not written (React drops it); the class says the form in a leading comment and
 *     an `angular-hostless` info;
 *   - the boundary: a fragment, a root chosen by a condition, a forwarded ref, a rest spread, a component as root, a
 *     component read as a value, a field React controls, an entry no component renders, keep today's `<ui-x style="display: contents">`, and there the
 *     `angular-host-element` / `angular-host-spacing` notes still fire; where the form applies they do not;
 *   - an interpolation beside text is its own text node (`<ng-container>`), a space between two is `&ngsp;`.
 * Every conversion runs the Angular compiler's strict template check (a type-error would show).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

const FIXTURES = join(PACKAGE_ROOT, 'tests', 'fixtures', 'hostless-angular');

const errors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error').map((d) => `${d.code}: ${d.message}`);
const codes = (r: TargetResult, code: string): string[] => r.diagnostics.filter((d) => d.code === code).map((d) => d.message);
/** The code with its whitespace runs folded to one space, so a pin does not depend on line breaks. */
const flat = (r: TargetResult): string => r.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');

async function compileFile(file: string): Promise<TargetResult> {
  const r = await compile(file, { targets: ['angular'] });
  const out = r.targets.find((x) => x.target === 'angular');
  assert.ok(out, 'angular was compiled');
  return out;
}

/** Compiles one source in a throwaway project inside the package. */
async function compileOne(source: string): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.hostless-angular-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Demo.tsx'), source);
    return await compileFile(join(dir, 'Demo.tsx'));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('hostless: each single-root child is its element, written with its attribute, no ui-* element left', async () => {
  const r = await compileFile(join(FIXTURES, 'Hostless.tsx'));
  assert.deepEqual(errors(r), []);
  assert.equal(r.status, 'clean');
  const code = flat(r);
  for (const [name, tag, attribute] of [
    ['Segment', 'button', 'uiSegment'],
    ['Row', 'li', 'uiRow'],
    ['Check', 'input', 'uiCheck'],
    ['Tag', 'span', 'uiTag'],
    ['Caption', 'label', 'uiCaption'],
    ['Crumb', 'a', 'uiCrumb'],
    ['Card', 'div', 'uiCard'],
  ]) {
    assert.ok(code.includes(`selector: '${tag}[${attribute}]'`), `${name}: selector`);
    assert.ok(code.includes(`/* Hostless: this component is its root element; write it as <${tag} ${attribute}>, not <ui-`), `${name}: said at the class`);
    assert.ok(codes(r, 'angular-hostless').some((m) => m.startsWith(`${name} is its root element on Angular: selector '${tag}[${attribute}]'`)), `${name}: said as info`);
    assert.match(code, new RegExp(`<${tag} ${attribute}[ >]`), `${name}: its caller writes the element`);
  }
  // no element selector of a child component is written anywhere (comments aside); only the entry, which no component
  // renders, keeps its element selector and display: contents host
  assert.doesNotMatch(code.replace(/\/\*[\s\S]*?\*\//g, ''), /<ui-/);
  assert.deepEqual([...code.matchAll(/selector: '(ui-[^']+)'/g)].map((m) => m[1]), ['ui-hostless-demo']);
  assert.equal(code.split('display: contents').length - 1, 1);
  // the root's own attributes, classes and listeners are host bindings; its children the template
  assert.match(code, /selector: 'li\[uiRow\]', changeDetection: ChangeDetectionStrategy\.OnPush, host: \{ class: 'border border-gray-400 px-2 py-1 odd:bg-gray-100 first:rounded-t-lg last:rounded-b-lg', '\[attr\.data-done\]': "done\(\) \? 'yes' : 'no'", '\(click\)': 'onToggle\.emit\(name\(\)\)', \}, template: `<ng-container>\{\{ name\(\) \}\}<\/ng-container>: @if \(done\(\)\) \{done\} @else \{open\}`, \}\)/);
  assert.match(code, /host: \{ type: 'checkbox', class: 'peer size-4', '\[attr\.aria-label\]': 'label\(\)', '\[checked\]': 'checked\(\)', '\(change\)': 'onChange\.emit\(!checked\(\)\)', \}, template: ``/);
  // every value a caller gives is bound (a static attribute would also be the element's own: `title` on a div)
  assert.ok(code.includes(`<div uiCard [title]="'Alpha'"></div>`));
  assert.ok(code.includes(`<input uiCheck [label]="'Notify'" [checked]="on()" (onChange)="on.set($event)">`));
  // the classes that read positions across these children are no longer said: the difference is gone
  assert.deepEqual(codes(r, 'angular-host-element'), []);
});

test('hostless: a class the child computes from className is a host binding that reads a hand-written caller\'s class as className', async () => {
  const r = await compileOne(`
export function Pill({ className, label }: { className?: string; label: string }) {
  return <span className={['rounded px-2', className].join(' ')}>{label}</span>;
}
export function Demo() {
  return <p><Pill className="font-bold" label="a" /></p>;
}
`);
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'span\[uiPill\]'/);
  assert.match(code, /'\[class\]': "\['rounded px-2', \(className\(\) \?\? classAttribute\)\]\.join\(' '\)"/);
  assert.match(code, /protected readonly classAttribute = inject\(new HostAttributeToken\('class'\), \{ optional: true,? \}\);/);
  assert.ok(code.includes(`<span uiPill [className]="'font-bold'" [label]="'a'"></span>`), code);
});

test('hostless: the boundary keeps the display: contents host, and its notes, where the form does not apply', async () => {
  const r = await compileOne(`
import { forwardRef, useState, type ReactNode } from 'react';
export function Pair({ label }: { label: string }) {
  return <><span className="first:font-bold">{label}</span><span>!</span></>;
}
export function Either({ wide }: { wide: boolean }) {
  return wide ? <div className="first:font-bold">wide</div> : <span className="first:font-bold">narrow</span>;
}
export const Field = forwardRef<HTMLInputElement, { name: string }>(function Field({ name }, ref) {
  return <input ref={ref} name={name} className="first:border" />;
});
export function Spread({ label, ...rest }: { label: string } & React.HTMLAttributes<HTMLButtonElement>) {
  return <button {...rest} className="peer-checked:font-bold">{label}</button>;
}
export function Wrapper({ children }: { children: ReactNode }) {
  return <Pair label="x" />;
}
export function Chosen({ text }: { text: string }) {
  return <i className="first:underline">{text}</i>;
}
export function Other({ text }: { text: string }) {
  return <u>{text}</u>;
}
export function Plain({ text }: { text: string }) {
  return <u>{text}</u>;
}
export function Typed() {
  const [v, setV] = useState('');
  return <input value={v} onChange={(e) => setV(e.target.value)} className="first:border" />;
}
export function Demo({ fancy }: { fancy: boolean }) {
  const Shown = fancy ? Chosen : Other;
  return (
    <div className="space-y-2">
      <Pair label="a" />
      <Pair label="b" />
      <Either wide />
      <Either wide={false} />
      <Field name="f" />
      <Field name="g" />
      <input type="checkbox" className="peer" />
      <Spread label="s" />
      <Wrapper>w</Wrapper>
      <Shown text="t" />
      <Typed />
      <Typed />
      <Plain text="p" />
    </div>
  );
}
`);
  const code = flat(r);
  for (const name of ['pair', 'either', 'field', 'spread', 'wrapper', 'chosen', 'other', 'typed']) {
    assert.match(code, new RegExp(`selector: 'ui-${name}', changeDetection: ChangeDetectionStrategy\\.OnPush,( imports: \\[[^\\]]*\\],)? host: \\{ style: 'display: contents',? \\}`), `${name} keeps its host`);
  }
  // (Chosen and Other are read as values, so an NgComponentOutlet creates them: they keep their element selector; Plain,
  // the same markup as Other but only rendered as a tag, is hostless)
  assert.match(code, /selector: 'u\[uiPlain\]'/);
  assert.deepEqual(codes(r, 'angular-hostless').map((m) => m.split(' ')[0]).sort(), ['Plain']);
  // their notes stay: each root's first: among siblings, the peer pair across a host, the spacing of hosts
  const host = codes(r, 'angular-host-element').join('\n');
  for (const name of ['Pair', 'Either', 'Field', 'Typed']) assert.match(host, new RegExp(`${name}'s root element carries "first:`), name);
  assert.match(host, /Spread's root element carries "peer-checked:font-bold"/);
  assert.ok(codes(r, 'angular-host-spacing').length > 0, 'the spacing of hosts is said');
});

test('hostless: a component whose callers write children Angular\'s parser would close its element before keeps its host', async () => {
  const r = await compileOne(`
import type { ReactNode } from 'react';
export function Note({ children }: { children: ReactNode }) {
  return <p className="note">{children}</p>;
}
export function Lead({ children }: { children: ReactNode }) {
  return <p className="lead">{children}</p>;
}
export function Box({ text }: { text: string }) {
  return <div className="box">{text}</div>;
}
export function Tile({ text }: { text: string }) {
  return <div className="tile">{text}</div>;
}
export function Demo() {
  return (
    <section>
      <Note><div>block</div></Note>
      <Lead>words <b>bold</b></Lead>
      <p><Box text="in a p" /></p>
      <Tile text="in a section" />
    </section>
  );
}
`);
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  // (`<p uiNote><div>` and `<p><div uiBox>` would not parse: Angular closes a p before a div)
  assert.match(code, /selector: 'ui-note'/);
  assert.match(code, /<ui-note>\s*<div>block<\/div>\s*<\/ui-note>/);
  assert.match(code, /selector: 'ui-box'/);
  assert.match(code, /<p>\s*<ui-box text="in a p" \/>\s*<\/p>/);
  assert.match(code, /selector: 'p\[uiLead\]'/);
  assert.match(code, /<p uiLead>words <b>bold<\/b><\/p>/);
  assert.match(code, /selector: 'div\[uiTile\]'/);
});

test('hostless: a spacing parent over hostless children says nothing; over a child with several root elements it still warns', async () => {
  const r = await compileOne(`
export function Line({ text }: { text: string }) {
  return <p className="text-sm">{text}</p>;
}
export function Two({ text }: { text: string }) {
  return <><p>{text}</p><p>{text}</p></>;
}
export function Demo() {
  return <div className="space-y-2"><Line text="a" /><Line text="b" /></div>;
}
export function Demo2() {
  return <div className="space-y-2"><Two text="a" /><Line text="b" /></div>;
}
`);
  assert.deepEqual(errors(r), []);
  const spacing = r.diagnostics.filter((d) => d.code === 'angular-host-spacing').map((d) => d.message);
  assert.equal(spacing.filter((m) => m.includes('<Line>')).length, 0, spacing.join('\n'));
  assert.ok(spacing.some((m) => m.includes('<Two>') && m.includes('several elements at the root')), spacing.join('\n'));
  const code = flat(r);
  assert.ok(code.includes('<div class="space-y-2"> <p uiLine [text]="\'a\'"></p> <p uiLine [text]="\'b\'"></p> </div>'), code);
});

test('hostless: a template value read by the root and by a child binding is inlined in the host binding and kept for the child', async () => {
  // (a regression of M5: `@let pausedValue = paused();` was dropped when its only read left in the template was a
  // child's attribute binding, `[paused]="pausedValue"`, and Angular's compiler then refused the class)
  const r = await compileFile(join(FIXTURES, 'let-read-by-child', 'Demo.tsx'));
  assert.deepEqual(errors(r), []);
  assert.equal(r.status, 'clean');
  assert.ok(r.validated, 'passes the Angular compiler');
  const code = flat(r);
  assert.ok(code.includes("selector: 'div[uiFrame]'"), code);
  // the host binding cannot read a template value: it reads the signal itself
  assert.ok(code.includes(`'[attr.data-paused]': "paused() ? '' : undefined"`), code);
  // the template keeps the value its child reads, declared once, before the first child
  assert.ok(code.includes('template: `@let pausedValue = paused();<div class="stage">'), code);
  assert.ok(code.includes('<span uiElapsed [paused]="pausedValue"></span>'), code);
  assert.equal(code.split('@let pausedValue').length - 1, 1);
});

test('hostless: a template value the root spreads is inlined in the host binding too', async () => {
  // (a regression of M5, found by the corpus sweep of 0.3.3: in `...propsValue.style` the spread's last dot was taken
  // for a member dot, the name stayed in the host binding, and Angular's compiler refused the class)
  const r = await compileOne(`
import type { CSSProperties, ReactNode } from 'react';
interface PanelProps { tone?: string; width?: number; style?: CSSProperties }
export function Panel({ props, children }: { props: PanelProps; children?: ReactNode }) {
  return (
    <div data-tone={props.tone} style={{ ...(props.width !== undefined ? { width: props.width } : {}), ...props.style }}>
      {children}
    </div>
  );
}
export function Demo() {
  return <Panel props={{ tone: 'calm', width: 120, style: { color: 'red' } }}>Hi</Panel>;
}
`);
  assert.deepEqual(errors(r), []);
  assert.equal(r.status, 'clean');
  assert.ok(r.validated, 'passes the Angular compiler');
  const code = flat(r);
  assert.ok(code.includes("selector: 'div[uiPanel]'"), code);
  // every read in the host binding is the signal's, the spread one included
  assert.ok(code.includes('...props().style'), code);
  assert.equal(code.includes('propsValue'), false, code);
});

test('text nodes: an interpolation beside text is its own text node; a lone one stays as it was', async () => {
  const r = await compileOne(`
import { useState } from 'react';
export function Demo({ item, plan }: { item: string; plan: string }) {
  const [count] = useState(0);
  return (
    <div>
      <button>{item} {count}</button>
      <span>Chosen: {plan}</span>
      <b>{item}</b>
      <i>{item}{count}</i>
    </div>
  );
}
`);
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  assert.ok(code.includes('<button><ng-container>{{ item() }}</ng-container>&ngsp;<ng-container>{{ count() }}</ng-container></button>'), code);
  assert.ok(code.includes('<span>Chosen: <ng-container>{{ plan() }}</ng-container></span>'), code);
  assert.ok(code.includes('<b>{{ item() }}</b>'), code);
  assert.ok(code.includes('<i><ng-container>{{ item() }}</ng-container><ng-container>{{ count() }}</ng-container></i>'), code);
});
