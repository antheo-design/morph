import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uncalledLines, unusedLines } from '../../src/targets/native/unused.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

const nodes = (files: Record<string, string>) => Object.entries(files).map(([file, code]) => ({ file, rel: file, code, deps: [], css: false }));

test('a helper no other file imports is not used, and neither is what only that one uses', () => {
  const isUnused = unusedLines(nodes({
    'core.ts': `export const ring = 1;\nconst inner = 2;\nexport const unused = () => inner;\nconst base = 3;\nexport function used() { return base; }\nexport { ring as edge };\n`,
    'app.tsx': `import { used, edge } from './core';\nexport const A = () => used();\nexport const B = () => edge;\n`,
  }));
  assert.deepEqual([1, 2, 3, 4, 5].map((line) => isUnused('core.ts', line)), [false, true, true, false, false]);
  assert.equal(isUnused('app.tsx', 3), false, 'all of the file that is converted is asked for');
});

test('through files that hand on, defaults, whole modules and late imports, too much is taken for used', () => {
  const core = `export default function Card() {}\nexport const other = 1;\n`;
  const named = unusedLines(nodes({ 'core.ts': core, 'index.ts': `export { default as Card } from './core';\nexport * from './core';\n`, 'app.tsx': `import { Card } from './index';\nexport const A = () => <Card />;` }));
  assert.deepEqual([named('core.ts', 1), named('core.ts', 2)], [false, true]);
  const whole = unusedLines(nodes({ 'core.ts': core, 'app.tsx': `import * as core from './core';\nexport const A = () => core.other;` }));
  assert.equal(whole('core.ts', 1), false);
  const late = unusedLines(nodes({ 'core.ts': core, 'app.tsx': `export const A = () => import('./core');` }));
  assert.equal(late('core.ts', 2), false);
});

test('all of a package is no part of the conversion', () => {
  const isUnused = unusedLines(nodes({
    'core.tsx': `import * as React from 'react';\nexport const look = 1;\nexport const Card = React.forwardRef(() => <b />);\n`,
    'app.tsx': `import * as React from 'react';\nimport { look } from './core';\nexport const A = () => <i key={React.useId()}>{look}</i>;`,
  }));
  assert.deepEqual([2, 3].map((line) => isUnused('core.tsx', line)), [false, true]);
});

test('of the output only what stands in a function nobody calls is unused', () => {
  const core = `export const used = 1;\nexport const save = () => {\n  new DOMParser();\n};\nexport const parser = new DOMParser();\nexport const made = (() => {\n  return new DOMParser();\n})();\nexport const list = [1].map(() => {\n  return new DOMParser();\n});\nexport class Store {\n  read() {\n    return new DOMParser();\n  }\n}\n`;
  const file = (path: string, contents: string) => ({ path, contents, kind: 'module' as const });
  const isUncalled = uncalledLines([file('app.tsx', `import { used } from './core';\nexport const A = () => used;`), file('core.ts', core)], 'app.tsx');
  assert.deepEqual([3, 5, 7, 10, 14].map((line) => isUncalled('core.ts', line)), [true, false, false, false, true]);
  assert.equal(uncalledLines([file('core.ts', core)], 'other.tsx')('core.ts', 3), false);
});

test('a browser function of a shared file that nobody calls keeps a component native', needsKit, async () => {
  const core = `export const sum = (a: number, b: number) => a + b;\nexport async function pictureOf(file: File) {\n  return createImageBitmap(file);\n}\n`;
  const out = await toNative({ 'core.ts': core, 'src.tsx': `import { sum } from './core';\nexport function A() { return <b>{sum(1, 2)}</b>; }` }, 'src.tsx', { validate: true });
  assert.deepEqual(out.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
  assert.ok(out.diagnostics.some((d) => d.code === 'rn-phone-name' && d.severity === 'info' && /createImageBitmap.*Nothing that was converted uses it\.$/.test(d.message)));
  assert.ok(!out.files.some((f) => f.kind === 'web'));
});

test('what is lost in a style nobody uses is told, and does not count against the component', needsKit, async () => {
  const core = `import type { CSSProperties } from 'react';
export const WIDE: CSSProperties = { width: 80 };
export const RING: CSSProperties = { WebkitMaskImage: 'linear-gradient(#000, #000)', maskImage: 'linear-gradient(#000, #000)' };
`;
  const own = await toNative({ 'core.ts': core, 'src.tsx': `import { WIDE } from './core';\nexport function A() { return <div style={WIDE}><b>x</b></div>; }` }, 'src.tsx', { webViews: false });
  assert.deepEqual(own.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.ok(own.diagnostics.some((d) => /mask-image.*Nothing that was converted uses it\./.test(d.message)));
  const taken = await toNative({ 'core.ts': core, 'src.tsx': `import { RING, WIDE } from './core';\nexport function B(props: { style: object }) { return <div style={{ ...WIDE, ...props.style }} />; }\nexport function A() { return <B style={RING} />; }` }, 'src.tsx', { webViews: false });
  assert.ok(taken.diagnostics.some((d) => d.severity === 'warning' && /mask/.test(d.message)));
});

test('a file that only a type is taken from runs nothing here, and who makes what it types is told what is lost', needsKit, async () => {
  const core = `export class Meter {
  root: { current: HTMLElement | null } | null = null;
  tell(share: number) {
    this.root?.current?.style.setProperty('--share', String(share));
  }
}
`;
  const typed = await toNative({ 'core.ts': core, 'src.tsx': `import type { Meter } from './core';\nexport function A({ meter }: { meter: Meter }) { return <button onClick={() => meter.tell(1)}>x</button>; }` }, 'src.tsx', { webViews: false });
  assert.deepEqual(typed.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.ok(typed.diagnostics.some((d) => /--share.*Nothing that was converted uses it\./.test(d.message)));
  const made = await toNative({ 'core.ts': core, 'src.tsx': `import { useState } from 'react';\nimport { Meter } from './core';\nexport function A() { const [meter] = useState(() => new Meter()); return <button onClick={() => meter.tell(1)}>x</button>; }` }, 'src.tsx', { webViews: false });
  assert.ok(made.diagnostics.some((d) => d.severity === 'error' && /--share/.test(d.message)));
});
