/**
 * The steps that rewrite the source before it is emitted (src/written) never end a compile: what they write can be read,
 * and code they do not know is refused by name.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { buildGraph, convertGraph } from '../../src/pipeline.js';
import { makeProject } from '../../src/analyzer/deps.js';
import { tempProject } from '../helpers.js';

const WEB = ['vue', 'svelte', 'angular'] as const;

async function said(code: string): Promise<{ target: string; status: string; errors: string }[]> {
  const project = tempProject({ 'Comp.tsx': code });
  try {
    const { targets } = await compile(project.file('Comp.tsx'), { targets: [...WEB] });
    return targets.map((r) => ({ target: r.target, status: r.status, errors: r.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`).join('\n') }));
  } finally {
    project.remove();
  }
}

test('a class that gives its state two first values is refused by name', async () => {
  const code = `import { Component } from 'react';
export class Comp extends Component<object, { open: boolean }> {
  state = { open: false };
  constructor(props: object) { super(props); this.state = { open: true }; }
  render() { return <p>{String(this.state.open)}</p>; }
}
`;
  for (const { target, status, errors } of await said(code)) {
    assert.equal(status, 'unsupported', target);
    assert.match(errors, /class-component: Comp is a class component that cannot be written as a function: it gives `this\.state` two first values\./, target);
  }
});

test("a hook of React's that a file has its own name for is refused by name when it is not called as a hook", async () => {
  const code = `import React from 'react';
function useTransitionPolyfill() {
  const startTransition = React.useCallback((callback: () => void) => callback(), []);
  return [false, startTransition] as const;
}
export const useTransition = React.useTransition || useTransitionPolyfill;
export function Comp() {
  const [n, setN] = React.useState(0);
  const [, start] = useTransition();
  return <button onClick={() => start(() => setN(n + 1))}>{n}</button>;
}
`;
  for (const { target, status, errors } of await said(code)) {
    assert.equal(status, 'unsupported', target);
    assert.match(errors, /react-useTransition/, target);
  }
});

test('an enum declared in two parts is one enum on Vue and Svelte', async () => {
  const code = `enum Tone { Low = 'low' }
enum Tone { High = 'high' }
export function Comp({ tone = Tone.Low }: { tone?: Tone }) { return <p>{tone} {Tone.High}</p>; }
`;
  for (const { target, status, errors } of await said(code)) if (target !== 'angular') assert.equal(status, 'clean', `${target} ${errors}`);
});

test('a step that fails refuses the file and does not end the compile', async () => {
  const project = tempProject({ 'Comp.tsx': 'export function Comp() { return <p>a</p>; }\n' });
  try {
    const file = project.file('Comp.tsx').replaceAll('\\', '/');
    const made = makeProject(file, {});
    const { nodes } = buildGraph(file, made);
    // code no step can read, as a step before it could have left it
    const broken = nodes.map((node) => ({ ...node, code: 'enum A { x }\nconst A = 1;\nexport function Comp( { return <p>a</p>; }\n' }));
    for (const target of WEB) {
      const { result } = await convertGraph(file, target, broken, made);
      assert.equal(result.status, 'unsupported', target);
      assert.ok(result.diagnostics.some((d) => d.severity === 'error' && d.file === 'Comp.tsx'), JSON.stringify(result.diagnostics));
    }
  } finally {
    project.remove();
  }
});

test("what a file adds to React's names of elements is not in the output, beside a hook that is written out", async () => {
  const project = tempProject({
    'Comp.tsx': `import { useTransition, useState } from 'react';
declare module 'react' {
  namespace JSX { interface IntrinsicElements { 'my-mark': { size?: string } } }
}
export function Comp() {
  const [n, setN] = useState(0);
  const [, start] = useTransition();
  return <button onClick={() => start(() => setN(n + 1))}>{n}</button>;
}
`,
  });
  try {
    const { targets } = await compile(project.file('Comp.tsx'), { targets: [...WEB] });
    for (const r of targets) {
      assert.equal(r.status, 'clean', `${r.target} ${r.diagnostics.map((d) => d.message).join('\n')}`);
      for (const f of r.files) assert.doesNotMatch(f.contents, /declare module/, `${r.target} ${f.path}`);
    }
  } finally {
    project.remove();
  }
});
