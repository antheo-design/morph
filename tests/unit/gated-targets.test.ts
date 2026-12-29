/**
 * Requests from the Angular side for shared code: a file whose data holds markup still compiles where that markup is not
 * printed (the gate declares the values it leaves out), React's HTML attribute types keep their keys for `Pick` and
 * `Omit`, and a setter a framework-free core calls with an updater applies it to the current state.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const TABLE = `
import { Star } from 'lucide-react';
export const ITEMS = [
  { title: 'Ready', icon: <Star size={14} /> },
  { title: 'Later', icon: null },
];
export function List() {
  return <ul>{ITEMS.map((item) => <li key={item.title}>{item.icon}{item.title}</li>)}</ul>;
}
`;

test('Angular: data holding markup is reported, and the file still compiles', async () => {
  const proj = tempProject({ 'List.tsx': TABLE });
  try {
    const r = await compile(proj.file('List.tsx'), { targets: ['angular'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assert.ok(tr.diagnostics.some((d) => d.code === 'module-jsx' && /data holds markup/.test(d.message)), 'the gate reports the markup');
    assert.deepEqual(tr.diagnostics.filter((d) => /Cannot find name/.test(d.message)).map((d) => d.message), []);
    // refused, so the pipeline does not run the compiler; the output still compiles
    assert.equal(tr.validated, false);
    assert.deepEqual((await compileAngular(tr.files, false, proj.dir)).problems, []);
  } finally {
    proj.remove();
  }
});

const ATTRS = `
import type { HTMLAttributes } from 'react';
export interface PanelProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value: string;
  onChange?: (value: string) => void;
}
export type PanelState = Pick<PanelProps, 'value' | 'className' | 'style'>;
export function Panel({ value, className, style }: PanelProps) {
  const state: PanelState = { value, className, style };
  return <div className={state.className} style={state.style}>{state.value}</div>;
}
`;

test("Angular: React's HTML attributes keep their keys for Pick and Omit", async () => {
  const proj = tempProject({ 'Panel.tsx': ATTRS });
  try {
    const r = await compile(proj.file('Panel.tsx'), { targets: ['angular'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assert.deepEqual(tr.diagnostics.filter((d) => /does not satisfy the constraint|Omit<unknown/.test(d.message)).map((d) => d.message), []);
    const text = tr.files.map((f) => f.contents).join('\n');
    assert.doesNotMatch(text, /Omit<unknown/);
    assert.match(text, /className\?: string;/);
  } finally {
    proj.remove();
  }
});

const CORE = `
import { useEffect, useRef, useState } from 'react';
export function Meter() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ends, setEnds] = useState({ start: false, end: false });
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let raf = 0;
    const frame = (now: number) => {
      const start = Math.sin(now / 500) > 0;
      const end = !start;
      setEnds((e) => (e.start === start && e.end === end ? e : { start, end }));
      ctx?.fillRect(0, 0, start ? 10 : 20, 10);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div><canvas ref={canvasRef} width={40} height={10} /><p>{ends.start ? 'start' : 'end'}</p></div>;
}
`;

test('a core setter called with an updater applies it to the current state', async () => {
  const proj = tempProject({ 'Meter.tsx': CORE });
  try {
    const r = await compile(proj.file('Meter.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], tr.target);
      const text = tr.files.map((f) => f.contents).join('\n');
      // the core takes an updater, and the component applies one to the state as it is now
      assert.match(text, /setEnds: \(\s*value:[\s\S]*?\| \(\(prev: \{ start: boolean; end: boolean \}\) => \{/, tr.target);
      assert.match(text, /typeof value === 'function' \? value\(/, tr.target);
    }
  } finally {
    proj.remove();
  }
});
