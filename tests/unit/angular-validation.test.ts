/**
 * Angular output that used to fail the Angular compiler: each form now compiles (ngtsc, strict), or is refused with a
 * located diagnostic instead of emitted code that does not compile.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function angular(source: string): Promise<{ ng: TargetResult; src: string }> {
  const p = tempProject({ 'Entry.tsx': source });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, src: ng.files.find((f) => f.path === 'entry.ts')?.contents ?? '' };
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

test('Angular validation: a loop item destructured with a nested array and a default reads members and elements', async () => {
  const { ng, src } = await angular(`
type Square = { pos: [number, number]; id: number; size?: number };
export default function Grid({ squares }: { squares: Square[] }) {
  return (
    <svg>
      {squares.map(({ pos: [x, y], id, size = 4 }) => (
        <rect key={id} x={x} y={y} width={size} height={size} />
      ))}
    </svg>
  );
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(src, /@let x = item\.pos\[0\];/);
  assert.match(src, /@let y = item\.pos\[1\];/);
  assert.match(src, /@let size = \(item\.size === undefined \? 4 : item\.size\);/);
  assert.doesNotMatch(src, /=> /);
});

test('Angular validation: an effect dependency computed from a prop reads the prop once, so it narrows', async () => {
  const { ng, src } = await angular(`
import { useEffect, useState } from 'react';
export default function Words({ text }: { text: string | string[] }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount((c) => c + 1);
  }, [Array.isArray(text) ? text.join('|') : text]);
  return <span>{count}</span>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /const text = this\.text\(\);\s*return Array\.isArray\(text\) \? text\.join\('\|'\) : text;/);
});

test('Angular validation: an object method whose every `this` the emitter wrote for the component becomes an arrow property', async () => {
  const { ng, src } = await angular(`
import { useEffect, useRef } from 'react';
function run(options: { onComplete(): void }) { options.onComplete(); }
export default function Once({ label }: { label: string }) {
  const played = useRef(false);
  useEffect(() => {
    run({ onComplete() { played.current = true; } });
  }, []);
  return <span>{label}</span>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(src, /onComplete: \(\) => \{\s*this\.played = true;/);
});

test('Angular validation: an object method whose `this` is in the React source keeps its own object, own keys or not', async () => {
  const { ng, src } = await angular(`
import { useEffect } from 'react';
type Tick = { n: number; extra?: number; step(): void };
export default function Ticker({ label }: { label: string }) {
  useEffect(() => {
    const tick: Tick = { n: 0, step() { this.n += this.extra ?? 1; } };
    tick.step();
  }, []);
  return <span>{label}</span>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.match(src, /step\(\) \{\s*this\.n \+= this\.extra \?\? 1;/);
});

test('Angular validation: an object method whose `this` means its object and that also reads the component is refused at its line', async () => {
  const { ng, src } = await angular(`
import { useEffect, useRef } from 'react';
type Tick = { n: number; step(): void };
export default function Ticker({ label }: { label: string }) {
  const played = useRef(false);
  useEffect(() => {
    const tick: Tick = {
      n: 0,
      step() { this.n++; played.current = true; },
    };
    tick.step();
  }, []);
  return <span>{label}</span>;
}
`);
  const refused = ng.diagnostics.find((d) => d.code === 'angular-object-this');
  assert.ok(refused, loud(ng).join(' | '));
  assert.equal(refused.severity, 'error');
  assert.equal(refused.line, 9);
  assert.match(refused.message, /object method step/);
  assert.equal(ng.status, 'unsupported');
  assert.doesNotMatch(src, /step: \(\) =>/);
});

test('Angular validation: an assertion to a Framer type is dropped, the value keeps its own type', async () => {
  const { ng, src } = await angular(`
import { motion, type MotionStyle } from 'framer-motion';
export default function Beam({ size = 50, color = 'red' }: { size?: number; color?: string }) {
  return <motion.div animate={{ opacity: 1 }} style={{ width: size, '--beam': color } as MotionStyle} />;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.doesNotMatch(src, /as unknown/);
  assert.doesNotMatch(src, /MotionStyle/);
});

test('Angular validation: a useCallback ref that also forwards the element makes it the public el query and keeps the rest', async () => {
  const { ng, src } = await angular(`
import { useCallback, useRef, type Ref } from 'react';
export default function Layer({ label, ref }: { label: string; ref?: Ref<HTMLDivElement> }) {
  const root = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback(
    (node: HTMLDivElement | null) => {
      root.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );
  return <div ref={setRoot} onClick={() => root.current?.focus()}>{label}</div>;
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /#el/);
  assert.match(src, /public readonly el = viewChild/);
  assert.doesNotMatch(src, /typeof ref/);
});

test('Angular validation: a render statement that assigns to a prop is refused at its line, not emitted as an assignment to an input', async () => {
  const { ng, src } = await angular(`
export default function Letters({ children }: { children: string | string[] }) {
  if (Array.isArray(children)) {
    children = children.join('');
  }
  const letters = children.split('');
  return <span>{letters.length}</span>;
}
`);
  const refused = ng.diagnostics.find((d) => d.code === 'angular-prop-write');
  assert.ok(refused, loud(ng).join(' | '));
  assert.equal(refused.severity, 'error');
  assert.equal(refused.line, 3);
  assert.match(refused.message, /prop children/);
  assert.doesNotMatch(src, /this\.children\(\) =/);
});

test('Angular validation: a destructured parameter of a callback passed to a child takes the type the child declares', async () => {
  const { ng, src } = await angular(`
import { useState } from 'react';
type Signup = { email: string; topics: string[] };
export function Form({ onSubscribe }: { onSubscribe: (s: Signup) => Promise<void> }) {
  return <button onClick={() => void onSubscribe({ email: 'a@b.c', topics: [] })}>Go</button>;
}
export default function Demo() {
  const [note, setNote] = useState('');
  return (
    <div>
      <Form onSubscribe={({ email, topics }) => new Promise<void>((resolve) => { setNote(email + topics.length); resolve(); })} />
      <p>{note}</p>
    </div>
  );
}
`);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src, /\(\{ email, topics \}: Signup\)/);
});
