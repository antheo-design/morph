/**
 * Types the shared code writes for every web target, asked for by the Angular side (each was an ngtsc error there and
 * a wrong type in Vue and Svelte): React 19's RefObject, a generic function's stub, a core's function input, a core's
 * box of an element ref, and a core whose body ends a path with a bare `return;`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import type { Target, TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function convert(files: Record<string, string>, target: Target, entry = 'Entry.tsx'): Promise<{ tr: TargetResult; all: string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: [target] });
    const tr = r.targets[0];
    assert.ok(tr, `${target} result`);
    // a file Angular refuses is not compiled by the pipeline (unsupported either way): its output is compiled here
    if (target === 'angular' && tr.status === 'unsupported') assert.deepEqual((await compileAngular(tr.files, false, p.dir)).problems, [], 'angular output compiles');
    else assert.ok(tr.validated, `${target} validated: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
    assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], `${target} type check`);
    return { tr, all: tr.files.map((f) => f.contents).join('\n') };
  } finally {
    p.remove();
  }
}

const BOX = `import type { RefObject } from 'react';
export default function Show({ box }: { box: RefObject<number> }) {
  return <i>{box.current}</i>;
}
`;

test('RefObject<T> holds T exactly on React 19\'s types, T or null before', async () => {
  const react19 = { 'Entry.tsx': BOX, 'node_modules/@types/react/package.json': '{ "name": "@types/react", "version": "19.2.0" }\n' };
  for (const target of ['vue', 'svelte'] as const) {
    const { all: on19 } = await convert(react19, target);
    assert.match(on19, /box: \{\s*current: number;?\s*\}/, `${target} on React 19`);
    const { all: on18 } = await convert({ 'Entry.tsx': BOX, 'node_modules/@types/react/package.json': '{ "name": "@types/react", "version": "18.3.12" }\n' }, target);
    assert.match(on18, /box: \{\s*current: number \| null;?\s*\}/, `${target} on React 18`);
  }
});

test('a generic function left as a stub keeps its type parameters, so calls with type arguments compile', async () => {
  const files = {
    'gl.tsx': "import { forwardRef } from 'react';\nexport function make<S extends object = {}>(seed: S, name: string) {\n  const C = forwardRef<HTMLDivElement>((_, ref) => <div ref={ref}>{name}</div>);\n  return C;\n}\n",
    'Entry.tsx': "import { make } from './gl';\nexport const Stage = make<{ n: number }>({ n: 1 }, 'stage');\nexport default function Entry() {\n  return <div>{String(Stage)}</div>;\n}\n",
  };
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const { tr, all } = await convert(files, target);
    assert.ok(tr.diagnostics.some((d) => d.code === 'module-jsx'), `${target}: still reported`);
    // names only: the bound and the default may name types the stub does not import
    assert.match(all, /export const make = <S,?>\(\.\.\._args: unknown\[\]\) => null;/, target);
  }
});

const CORE = `import { useCallback, useEffect, useRef } from 'react';

export default function Tunnel({ speed }: { speed: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dot = useRef<HTMLSpanElement>(null);
  const progressAt = useCallback((t: number) => {
    const p = (t * speed) % 1;
    return Math.min(1, Math.max(0, p));
  }, [speed]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    let id = 0;
    const loop = (time: number) => {
      const p = progressAt(time);
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.fillRect(p * el.width, 0, 4, 4);
      const d = dot.current;
      if (d) d.style.left = \`\${p * 100}%\`;
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [progressAt]);
  return (
    <div>
      <canvas ref={canvas} />
      <span ref={dot} />
    </div>
  );
}
`;

test('a core types a callback input by what it returns, an element box as possibly empty, and allows a bare return', async () => {
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const { all } = await convert({ 'Entry.tsx': CORE }, target);
    assert.match(all, /progressAt: \(t: number\) => number;/, target);
    assert.match(all, /dot: \{\s*current: HTMLSpanElement \| null;\s*\}/, target);
    assert.match(all, /if \(!el\) return;/, target);
    assert.match(all, /\): \(\(\) => void\) \| undefined \{/, target);
  }
});
