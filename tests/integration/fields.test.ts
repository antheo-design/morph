import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { transformSync } from 'esbuild';
import { compile as compileSvelte } from 'svelte/compiler';
import { compileFile } from '../../src/pipeline.js';
import { prove } from '../../src/proof/index.js';
import { readAngular } from '../../src/readers/angular/index.js';
import { readReact } from '../../src/readers/react/index.js';
import { readSvelte } from '../../src/readers/svelte/index.js';
import { readVue } from '../../src/readers/vue/index.js';
import { PUT_BACK_SOURCE } from '../../src/targets/shared/field-helpers.js';
import type { CompileResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED, firstDifference, load, play, type Run } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

/**
 * Form fields. React puts a controlled field back after every event, and never writes to one that only has a default.
 * Each component here is typed into, ticked and drawn again, in React and in the three frameworks.
 */
const HEAD = `import { useState } from 'react';
type Props = { name: string; onLog: (said: string) => void };
`;
const field = (jsx: string, before = ''): string => `${HEAD}export default function T({ name, onLog }: Props) {
  const [text, setText] = useState(name);
  const [on, setOn] = useState(false);
  const [n, setN] = useState(0);
${before}  return <form><button type="button" onClick={() => { setN(n + 1); onLog(text); }}>{n} {on ? 'on' : 'off'} {text}</button>${jsx}</form>;
}
`;

/** Only the start is given: what is typed stays, whatever else is drawn. */
const STARTS: Record<string, string> = {
  'a default from a prop': field('<input defaultValue={name} />'),
  'a default that changes': field('<input defaultValue={`v${n}`} />'),
  'a default that is empty at first': field('<input defaultValue={n ? `v${n}` : ""} />'),
  'a number': field('<input type="number" defaultValue={n + 1} />'),
  'a range beside its limits': field('<input type="range" defaultValue={n + 150} min={100} max={200} />'),
  'a box': field('<input type="checkbox" defaultChecked={name.length > 2} />'),
  'a box whose default changes': field('<input type="checkbox" defaultChecked={n % 2 === 0} />'),
  'a longer text': field('<textarea defaultValue={name} rows={2} />'),
  'a choice': field('<select defaultValue={name}><option value="ann">Ann</option><option value="bob">Bob</option><option value="cy">Cy</option></select>'),
  'a choice from a list': field('<select defaultValue={name}>{["ann", "bob", "cy"].map((x) => <option key={x} value={x}>{x}</option>)}</select>'),
  'a default in a list': field('<ul>{["ann", name].map((x, i) => <li key={i}><input defaultValue={x} /></li>)}</ul>'),
};

/** The handler does not take over what was typed, or takes over something else. */
const REFUSES: Record<string, string> = {
  'a text that stays': field('<input value={text} onChange={() => onLog(text)} />'),
  'a text in capitals': field('<input value={text} onChange={(e) => setText(e.target.value.toUpperCase())} />'),
  'a text without spaces around it': field('<input value={text} onChange={(e) => setText(e.target.value.trim().slice(0, 2))} />'),
  'a parent that is asked': field('<input value={name} onChange={(e) => onLog(e.target.value)} />'),
  'a longer text that stays': field('<textarea value={text} onChange={(e) => { if (e.target.value.length < 2) setText(e.target.value); }} />'),
  'a box that stays': field('<input type="checkbox" checked={on} onChange={() => onLog("no")} />'),
  'a box that turns on once': field('<input type="checkbox" checked={on} onChange={() => setOn(true)} />'),
  'a box that is a component of its own': `${field('<Tick label="keep" checked={on} onChange={() => onLog("no")} /><Tick label="once" checked={on} onChange={() => setOn(true)} />')}
export function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return <input type="checkbox" aria-label={label} checked={checked} onChange={() => onChange()} />;
}
`,
  'radios a parent holds': field('<fieldset>{["ann", "bob", "cy"].map((x) => <label key={x}><input type="radio" name="who" checked={name === x} onChange={() => onLog(x)} />{x}</label>)}</fieldset>'),
  'a choice a parent holds': field('<select value={name} onChange={(e) => onLog(e.target.value)}><option value="ann">Ann</option><option value="bob">Bob</option></select>'),
};

/** The handler stores exactly what is typed: nothing to put back, and the plain field stays plain. */
const STORES: Record<string, string> = {
  'a text': field('<input value={text} onChange={(e) => setText(e.target.value)} />'),
  'a text and more': field('<input value={text} onChange={change} />', '  const change = (e: React.ChangeEvent<HTMLInputElement>) => { const next = e.target.value; setText(next); onLog(next); };\n'),
  'a member of an object': field('<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />', "  const [form, setForm] = useState({ city: 'Rome', zip: '1' });\n"),
  'a member set from the old object': field('<input value={form.city} onChange={(e) => setForm((old) => ({ ...old, city: e.target.value }))} />', "  const [form, setForm] = useState({ city: 'Rome', zip: '1' });\n"),
  'a box turned around': field('<input type="checkbox" checked={on} onChange={() => setOn(!on)} />'),
  'a box as it is': field('<input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />'),
  'radios': field('<fieldset>{["ann", "bob"].map((x) => <label key={x}><input type="radio" name="who" checked={text === x} onChange={() => setText(x)} />{x}</label>)}</fieldset>'),
  'a choice': field('<select value={text} onChange={(e) => setText(e.target.value)}><option value="ann">Ann</option><option value="bob">Bob</option></select>'),
};

/** A field in a component of its own, and one that takes a value, a default, both or neither. */
const kit = (parts: string, jsx: string): string => `${HEAD}${parts}
export default function T({ name, onLog }: Props) {
  const [text, setText] = useState(name);
  const [n, setN] = useState(0);
  const all = (e: React.MouseEvent<HTMLButtonElement>) => { setN(n + 1); onLog([...e.currentTarget.form!.elements].map((x) => (x as HTMLInputElement).value).join('|')); };
  return <form><button type="button" onClick={all}>{n} {text}</button>${jsx}</form>;
}
`;
const INPUT = "function Input({ defaultValue, ...props }: React.ComponentProps<'input'>) { return <input className=\"f\" defaultValue={defaultValue} {...props} />; }";
const FIELD = 'type Given = { value?: string; defaultValue?: string; onChange?: (v: string) => void };\nfunction Field({ value, defaultValue, onChange }: Given) { return <input value={value} defaultValue={defaultValue} onChange={(e) => onChange?.(e.target.value)} />; }';
const GIVEN: Record<string, string> = {
  'a controlled field in a second component of the file': kit('function Field({ value, onChange }: { value: string; onChange: (v: string) => void }) { return <input value={value} onChange={(e) => onChange(e.target.value)} />; }', '<Field value={text} onChange={(v) => { onLog(v); if (v.length < 3) setText(v); }} />'),
  'a default in a second component, and no value': kit(FIELD, '<Field defaultValue={name + n} onChange={(v) => { setN(n + 1); onLog(v); }} />'),
  'a longer text in a second component, beside an effect': kit('function Note({ start }: { start: string }) { return <textarea defaultValue={start} />; }', '<Note start={name} />').replace('  const all', '  useEffect(() => { onLog(`n ${n}`); }, [n]);\n  const all').replace('{ useState }', '{ useEffect, useState }'),
  'a value before a default': kit(FIELD, '<Field value={name} defaultValue={`other ${n}`} onChange={onLog} />'),
  'both from an exported component': kit(`export ${FIELD.replace(/^(.*)\n/, '$1\nexport ')}`.replace('export type', 'type'), '<Field value={n > 90 ? name : undefined} defaultValue={name + n} onChange={onLog} />'),
  'boxes and a hidden field without a default': kit(INPUT, '<Input type="checkbox" name="plan" value={name} /><Input type="hidden" name="token" value={name} /><Input type="checkbox" name="terms" />'),
  'a value that is not there': kit('', '<input value={n > 90 ? name : undefined} onChange={(e) => onLog(e.target.value)} />'),
  'a number that is written longer': kit('', '<input type="number" step="0.1" value={n > 90 ? 2 : 1} onChange={() => onLog(text)} /><button type="button" onClick={(e) => { (e.currentTarget.previousElementSibling as HTMLInputElement).value = "1.0"; setN(n + 1); }}>.0</button>'),
};

async function converted(code: string): Promise<CompileResult> {
  const project = tempProject({ 'T.tsx': code });
  try {
    return await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
  } finally {
    project.remove();
  }
}
type Target = 'vue' | 'svelte' | 'angular';
const filesOf = (result: CompileResult, target: string): Record<string, string> => Object.fromEntries((result.targets.find((x) => x.target === target)?.files ?? []).map((f) => [f.path, f.contents]));
const PROPS = { name: 'bob', onLog: CALLED };
const ACTIONS = 24;

const SIDES: Record<Target, { read: typeof readVue; main: RegExp; run: (files: Record<string, string>, main: string) => Promise<Run>; plainly: (run: Run) => Run }> = {
  vue: { read: readVue, main: /^T\.vue$/, run: (files, main) => playVue({ files, main, props: PROPS, actions: ACTIONS }), plainly: vuely },
  svelte: { read: readSvelte, main: /^T\.svelte$/, run: (files, main) => playSvelte({ files, main, props: PROPS, ownNames: { onLog: 'onLog' }, actions: ACTIONS }), plainly: sveltely },
  angular: { read: readAngular, main: /^t(?:\.component)?\.ts$/, run: (files, main) => playAngular({ files, main, props: PROPS, actions: ACTIONS }), plainly: angularly },
};

/**
 * What Proof cannot say yet: that `defaultChecked` is on or off, that a radio which stores its
 * own row is right, and that `{{ ' ' }}` in an Angular template is a text. The page below decides those.
 */
const NOT_SAID = /\/defaultChecked: differs|: open, React puts `\w+ === item` back into the field|The Angular reader has no reading for this string literal/;

async function check(code: string, target: Target): Promise<string> {
  const files = filesOf(await converted(code), target);
  const side = SIDES[target];
  const main = Object.keys(files).find((f) => side.main.test(f));
  assert.ok(main, `${target}: ${Object.keys(files).join(' ')}`);
  const units = Object.keys(files).filter((f) => /\.(vue|svelte|ts)$/.test(f)).map((file) => side.read({ file, code: files[file]!, files: new Map(Object.entries(files)) }));
  const reports = prove([readReact({ file: 'T.tsx', code, files: new Map([['T.tsx', code]]) })], units);
  assert.deepEqual(reports.flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved').map((o) => `${o.id}: ${o.verdict}, ${o.reason}`)).filter((said) => !NOT_SAID.test(said)), [], files[main]);
  await sameOnThePage(code, target, files, main);
  return files[main]!;
}

async function sameOnThePage(code: string, target: Target, files: Record<string, string>, main: string): Promise<void> {
  const side = SIDES[target];
  const inReact = await play((await load(code, 'T.tsx', null)).default, PROPS, ACTIONS);
  const apart = firstDifference(side.plainly(inReact), side.plainly(await side.run(files, main)));
  assert.equal(apart, null, `${JSON.stringify(apart, null, 1)}\n${files[main]}`);
}

for (const target of ['vue', 'svelte', 'angular'] as const) {
  describe(`fields in ${target}`, () => {
    for (const [name, code] of Object.entries({ ...STARTS, ...REFUSES })) it(name, { skip: NO_PAGE }, async () => void (await check(code, target)));
    for (const [name, code] of Object.entries(GIVEN)) {
      it(`on the page: ${name}`, { skip: NO_PAGE }, async () => {
        const files = filesOf(await converted(code), target);
        await sameOnThePage(code, target, files, Object.keys(files).find((f) => SIDES[target].main.test(f))!);
      });
    }
    for (const [name, code] of Object.entries(STORES)) {
      it(`plain: ${name}`, { skip: NO_PAGE }, async () => {
        const made = await check(code, target);
        if (target !== 'angular') assert.doesNotMatch(made, /controlled/i);
      });
    }
  });
}

it('a textarea has its default in what the Svelte server sends', async () => {
  const made = filesOf(await converted(STARTS['a longer text']!), 'svelte')['T.svelte']!;
  assert.match(compileSvelte(made, { filename: 'T.svelte', generate: 'server' }).js.code, /\$\.escape\(untrack\(\(\) => name\)\)/);
});

it('a number field keeps "1.0" for the number 1, and not for the text "1"', () => {
  class Input {
    type = 'number';
    constructor(public value: string) {}
  }
  const code = transformSync(`function make(HTMLInputElement, HTMLSelectElement) {\n${PUT_BACK_SOURCE}\nreturn show;\n}`, { loader: 'ts' }).code;
  const show = (new Function(`${code}\nreturn make;`)() as (input: typeof Input, select: unknown) => (field: Input, held: { value?: unknown }) => void)(Input, class {});
  // [typed, held, shown], each as React's comparison `node.value != value` has it
  for (const [typed, value, shown] of [['1.0', 1, '1.0'], ['01', 1, '01'], ['1.0', '1', '1'], ['007', '7', '7'], ['', 0, '0'], ['12', 1, '1'], ['12', undefined, '12'], ['12', null, '12']] as const) {
    const field = new Input(typed);
    show(field, { value });
    assert.equal(field.value, shown, `${JSON.stringify(typed)} with ${JSON.stringify(value)}`);
  }
});
