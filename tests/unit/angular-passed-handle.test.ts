/**
 * A forwarded ref put on child components on Angular (passed-handle.ts): React's ref holds the handle of the one child
 * rendered now, so the component queries each child it puts the ref on and passes every handle member on as a public
 * getter that reads the child rendered now (undefined where that child's handle lacks the member). Only where exactly
 * one of them is always rendered and the ref is used nowhere else; any other shape keeps the forward-ref warning.
 * Each converted output is checked by the real Angular compiler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return ng;
  } finally {
    p.remove();
  }
}

const codes = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code);
const file = (ng: TargetResult, re: RegExp): string => ng.files.find((f) => re.test(f.path))?.contents ?? '';

async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

const PAINTERS = `
import { forwardRef, useImperativeHandle, useRef } from 'react';
export interface PainterHandle { paint: (color: string) => void; stripe?: () => void }
export const Solid = forwardRef<PainterHandle, { size: number }>(function Solid({ size }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useImperativeHandle(ref, () => ({ paint: (color: string) => { const c = canvas.current?.getContext('2d'); if (c) { c.fillStyle = color; c.fillRect(0, 0, size, size); } } }));
  return <canvas ref={canvas} width={size} height={size} />;
});
export const Striped = forwardRef<PainterHandle, { size: number }>(function Striped({ size }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useImperativeHandle(ref, () => ({
    paint: (color: string) => { const c = canvas.current?.getContext('2d'); if (c) { c.fillStyle = color; c.fillRect(0, 0, size, 10); } },
    stripe: () => { canvas.current?.getContext('2d')?.clearRect(0, 0, 4, size); },
  }));
  return <canvas ref={canvas} width={size} height={size} />;
});
`;

test('a ref passed on to one of two children by an early return: a query each, a getter per member', async () => {
  const ng = await angular({
    'Painters.tsx': PAINTERS,
    'Entry.tsx': `
import { forwardRef, useRef } from 'react';
import { Solid, Striped, type PainterHandle } from './Painters';
export const Any = forwardRef<PainterHandle, { striped: boolean }>(function Any({ striped }, ref) {
  if (striped) return <Striped size={40} ref={ref} />;
  return <Solid size={40} ref={ref} />;
});
export default function Entry() {
  const painter = useRef<PainterHandle>(null);
  return <div><Any striped={false} ref={painter} /><button onClick={() => painter.current?.paint('red')}>Paint</button></div>;
}
`,
  });
  assert.deepEqual(codes(ng), []);
  const out = file(ng, /entry\.ts$/);
  // each target named by a template variable its query reads (`striped` is a prop, so the query takes another name)
  for (const tag of ['Striped', 'Solid']) {
    const query = new RegExp(`private readonly (\\w+) = viewChild\\('(\\w+)', \\{\\s*read: ${tag},?\\s*\\}\\)`).exec(out);
    assert.ok(query, `a query for ${tag}`);
    assert.match(out, new RegExp(`<ui-${tag.toLowerCase()} [^>]*#${query[2]}\\b`));
  }
  assert.match(out, /public get paint\(\) \{\s*const target1 = this\.\w+\(\);\s*if \(target1\) return target1\.paint;\s*const target2 = this\.\w+\(\);\s*if \(target2\) return target2\.paint;/);
  // the solid painter's handle has no stripe: undefined while it is the one rendered, as React's ref.current.stripe
  assert.match(out, /public get stripe\(\) \{\s*const target1 = this\.\w+\(\);\s*if \(target1\) return target1\.stripe;\s*if \(this\.\w+\(\)\) return undefined;/);
  await assertCompiles(ng);
});

test('a ref passed on through two components (always rendered, then by condition)', async () => {
  const ng = await angular({
    'Painters.tsx': PAINTERS,
    'Entry.tsx': `
import { forwardRef } from 'react';
import { Solid, Striped, type PainterHandle } from './Painters';
const Any = forwardRef<PainterHandle, { striped: boolean }>(function Any({ striped }, ref) {
  return striped ? <Striped size={40} ref={ref} /> : <Solid size={40} ref={ref} />;
});
export const Framed = forwardRef<PainterHandle, { striped: boolean }>(function Framed({ striped }, ref) {
  return <div className="frame"><Any striped={striped} ref={ref} /></div>;
});
export default Framed;
`,
  });
  assert.deepEqual(codes(ng), []);
  const out = file(ng, /entry\.ts$/);
  assert.match(out, /read: Any/);
  assert.match(out, /public get stripe\(\)/);
  await assertCompiles(ng);
});

test('an inline callback ref: a warning unless a null call then an element call settles as the element call alone', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useRef, useState } from 'react';
let calls = 0;
export default function Entry() {
  const [n, setN] = useState(0);
  const items = useRef(new Map<string, HTMLSpanElement>());
  const ready = useRef(new Set<string>());
  const box = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={(el) => { box.current = el; }}>
      {['a', 'b'].map((id) => (
        <span key={id} ref={(el) => { if (el) items.current.set(id, el); else items.current.delete(id); }}>{id}</span>
      ))}
      {['c'].map((id) => (
        <span key={id} ref={(el) => { if (el) items.current.set(id, el); else { items.current.delete(id); ready.current.delete(id); } }}>{id}</span>
      ))}
      <b ref={(el) => { calls++; }}>{n}</b>
      <button onClick={() => setN(n + 1)}>+</button>
    </div>
  );
}
`,
  });
  const lines = ng.diagnostics.filter((d) => d.code === 'ref-callback').map((d) => d.line);
  // the null branch that also clears `ready`, and the count; not the box store or the map set/delete pair
  assert.equal(lines.length, 2, ng.diagnostics.map((d) => `${d.code} ${d.line}`).join(', '));
  await assertCompiles(ng);
});

test('a condition with no else, two at once, a loop, or a ref read elsewhere: not passed on', async () => {
  const shapes = [
    'return <div>{striped && <Striped size={40} ref={ref} />}</div>;',
    'return <div><Striped size={40} ref={ref} /><Solid size={40} ref={ref} /></div>;',
    'return <div>{[1, 2].map((n) => <Solid key={n} size={n} ref={ref} />)}</div>;',
    'console.log(ref); return <Solid size={40} ref={ref} />;',
  ];
  for (const body of shapes) {
    const ng = await angular({
      'Painters.tsx': PAINTERS,
      'Entry.tsx': `
import { forwardRef } from 'react';
import { Solid, Striped, type PainterHandle } from './Painters';
export default forwardRef<PainterHandle, { striped: boolean }>(function Entry({ striped }, ref) {
  ${body}
});
`,
    });
    assert.ok(codes(ng).includes('forward-ref'), `${body}: ${codes(ng).join(', ')}`);
    assert.doesNotMatch(file(ng, /entry\.ts$/), /public get paint\(\)/, body);
  }
});
