/**
 * React's onFocus and onBlur listen to focusin and focusout, which bubble: a wrapper hears its descendants' focus. On
 * Angular they bind (focusin)/(focusout) on any element that can hold a focusable descendant, and stay (focus)/(blur)
 * on a form control, where both are the same event. React's wheel/touchstart/touchmove listeners are passive: a
 * preventDefault in them does nothing in React, which Angular's listener cannot match, so it is said (a warning).
 * Checked by the real Angular compiler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(source: string): Promise<TargetResult> {
  const p = tempProject({ 'Entry.tsx': source });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return ng;
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
const main = (ng: TargetResult): string => ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';

test('Angular: onFocus/onBlur on a wrapper hear its descendants (focusin/focusout); on a form control they stay focus/blur', async () => {
  const ng = await angular(`
import { useState } from 'react';
export default function Field() {
  const [inside, setInside] = useState(false);
  const [typing, setTyping] = useState(false);
  return (
    <div className={inside ? 'on' : ''} onFocus={() => setInside(true)} onBlur={() => setInside(false)}>
      <input onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />
      <span>{typing ? 'typing' : 'idle'}</span>
    </div>
  );
}
`);
  assert.deepEqual(loud(ng), []);
  const src = main(ng);
  assert.match(src, /<div[^>]*\(focusin\)="[^"]*"[^>]*\(focusout\)="[^"]*"/);
  assert.match(src, /<input[^>]*\(focus\)="[^"]*"[^>]*\(blur\)="[^"]*"/);
  assert.doesNotMatch(src, /<div[^>]*\(focus\)=/);
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
});

test('Angular: a wheel handler that calls preventDefault is said (React listens passively, the call does nothing there)', async () => {
  const ng = await angular(`
import { useState } from 'react';
export default function Knob() {
  const [v, setV] = useState(0);
  const wheel = (e: React.WheelEvent) => {
    e.preventDefault();
    setV(v + (e.deltaY < 0 ? 1 : -1));
  };
  return <div onWheel={wheel} onTouchMove={(e) => setV(e.touches.length)}>{v}</div>;
}
`);
  const warned = loud(ng).filter((d) => d.startsWith('angular-passive-event:'));
  assert.equal(warned.length, 1, loud(ng).join('\n'));
  assert.match(warned[0] ?? '', /onWheel calls preventDefault/);
  assert.equal(ng.status, 'partial');
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
});
