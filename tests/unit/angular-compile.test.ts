/**
 * Angular output the real compiler (ngtsc, strict templates) refused, one test per shape: each is the smallest React
 * source that showed it, and each asserts the emitted files compile.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<{ ng: TargetResult; src: (path: string) => string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, src: (path) => ng.files.find((f) => f.path === path)?.contents ?? '' };
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

/** The real compiler over every emitted file: no problem at all. */
async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

test('Angular compile: an icon prop the icon directive has no input for is an attribute of its <svg>', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { Check } from 'lucide-react';
export default function Mark({ on }: { on: boolean }) {
  return <span><Check size={14} aria-hidden="true" className="mark" data-on={on ? '' : undefined} /></span>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /\[attr\.data-on\]="on\(\) \? '' : undefined"/);
  assert.match(src('entry.ts'), /\[size\]="14"/);
});

test('Angular compile: a condition alias over an optional chain (`!!levels?.length`) still narrows in a computed', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
function nearest(v: number, list: number[]): number {
  return list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), list[0] ?? v);
}
export default function Snap({ levels, marks }: { levels?: number[]; marks: number[] }) {
  const levelMode = !!levels?.length;
  const snaps = levelMode ? levels : marks;
  return <output>{nearest(3, snaps)}</output>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /!!\w+\?\.length/);
});

test('Angular compile: a prop typed by a generic declaration of another file is typed as this component sees it', async () => {
  const { ng, src } = await angular({
    'types.ts': `
export interface Item { id: string; label: string }
export interface PickerProps<D extends Item = Item> {
  value?: string | null;
  onPick?: (id: string | null, item: D | null) => void;
}
export type UseProps<D extends Item> = Pick<PickerProps<D>, 'value' | 'onPick'>;
export interface MusicProps extends UseProps<Item> {
  items: Item[];
}
`,
    'Entry.tsx': `
import type { MusicProps } from './types';
export default function Music({ items, value, onPick }: MusicProps) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>
          <button aria-pressed={item.id === value} onClick={() => onPick?.(item.id, item)}>{item.label}</button>
        </li>
      ))}
    </ul>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.doesNotMatch(src('entry.ts'), /\bD\b/);
});

test('Angular compile: handlers a hook returns take the plain DOM event, React types mapped', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import type React from 'react';
import { useRef } from 'react';

export function useDrag(on: boolean) {
  const at = useRef(0);
  if (!on) return null;
  return (index: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      at.current = e.currentTarget.clientWidth + e.clientX + index;
    },
  });
}

export default function Row({ on }: { on: boolean }) {
  const drag = useDrag(on);
  return <div onPointerDown={(e) => drag?.(0).onPointerDown(e)}>row</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.doesNotMatch(src('entry.ts'), /React\./);
  assert.match(src('entry.ts'), /\(e\.currentTarget as HTMLElement\)/);
});

test('Angular compile: a row value declared after an early return opens the branch that reads it, narrowed', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
type Col = 'name' | 'size';
type Custom = { id: string; label: string };
const WIDTH: Record<Col, number> = { name: 120, size: 60 };
function widthOf(c: Col): number {
  return WIDTH[c];
}
export default function Head({ cols }: { cols: (Col | Custom)[] }) {
  return (
    <tr>
      {cols.map((c) => {
        if (typeof c !== 'string') return <th key={c.id}>{c.label}</th>;
        const w = widthOf(c);
        return <th key={c} data-w={w}>{c}</th>;
      })}
    </tr>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /@else \{\s*@let w = widthOf\(c\);/);
});

test('Angular compile: a spread of an object whose keys React knows binds each key on its own', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
type Item = { label: string; size?: number; onPick?: () => void };
function Chip({ label, size = 24, onPick }: { label: string; size?: number; onPick?: () => void }) {
  return <button style={{ fontSize: size }} onClick={() => onPick?.()}>{label}</button>;
}
export default function Chips({ items }: { items: Item[] }) {
  return <div>{items.map((item) => <Chip key={item.label} {...item} />)}</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-spread'), loud(ng).join(' | '));
  assert.match(src('entry.ts'), /\[label\]="item\.label"/);
  assert.match(src('entry.ts'), /\[size\]="item\.size \?\? 24"/);
});

test('Angular compile: children typed as text are a `children` input the parent binds its text to', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
function Label({ children, size = 12 }: { children: string; size?: number }) {
  return <b title={children} style={{ fontSize: size }}>{children.toUpperCase()}</b>;
}
export default function Card({ name }: { name: string }) {
  return (
    <div>
      <Label>Hello</Label>
      <Label size={14}>{name}</Label>
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-children-value'), loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /children = input\.required<string>\(\)/);
  assert.match(code, /\[children\]="'Hello'"/);
  assert.match(code, /\[children\]="name\(\)"/);
  assert.doesNotMatch(code, /<ng-content/);
});

test('Angular compile: a provider under a condition provides its value while the condition holds, the one above otherwise', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { createContext, useContext } from 'react';
const Fan = createContext({ speed: 1 });
const STILL = { speed: 0 };
function Blade() {
  const { speed } = useContext(Fan);
  return <i data-speed={speed} />;
}
export default function Rotor({ spin }: { spin: boolean }) {
  return <div>{spin ? <Blade /> : <Fan.Provider value={STILL}><Blade /></Fan.Provider>}</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'context-provider'), loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /private readonly fanAbove = inject\(Fan, \{\n    skipSelf: true,\n  \}\);/);
  assert.match(code, /fanValue = computed\(\(\) => \(!this\.spin\(\) \? STILL : this\.fanAbove\(\)\)\)/);
});

test('Angular compile: a prop read off the props object beside a body value of its name takes another member', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
const PAPERS: Record<string, string> = { cotton: '#fff' };
export function Sheet(props: { paper?: string; size?: number }) {
  const paperRaw = props.paper ?? 'cotton';
  const paper = PAPERS[paperRaw] ?? paperRaw;
  return <div style={{ background: paper, width: props.size }} />;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /paperInput = input<string \| undefined>\(undefined, \{\n    alias: 'paper',\n  \}\)/);
  assert.match(code, /paperRaw = computed\(\(\) => this\.paperInput\(\) \?\? 'cotton'\)/);
});

test('Angular compile: a value that may be undefined bound to an input with a default takes that default, as React does', async () => {
  const { ng, src } = await angular({
    'case.tsx': `
export function Case({ shape = 'flat', label }: { shape?: 'flat' | 'round'; label: string }) {
  return <i data-shape={shape}>{label}</i>;
}
`,
    'Entry.tsx': `
import { Case } from './case';
type Tier = { label: string; shape?: 'flat' | 'round' };
export default function Row({ tiers }: { tiers: Tier[] }) {
  return <div>{tiers.map((t) => <Case key={t.label} label={t.label} shape={t.shape} />)}</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /\[shape\]="t\.shape \?\? 'flat'"/);
});

test('Angular compile: a memo annotated with a type keeps it, and a call returning a handler gets the event only if it takes one', async () => {
  const { ng, src } = await angular({
    'surface.tsx': `
export type Look = { metal: 'foil' | 'none'; depth: number };
export function Surface({ look }: { look: Look }) {
  return <i data-m={look.metal} data-d={look.depth} />;
}
`,
    'Entry.tsx': `
import { useMemo, useRef } from 'react';
import { Surface, type Look } from './surface';
export function Effect(props: { foil?: boolean; depth?: number; items: string[] }) {
  const look: Look = useMemo(() => ({ metal: props.foil ? 'foil' : 'none', depth: props.depth ?? 1 }), [props.foil, props.depth]);
  const left = useRef<number[]>([]);
  const leave = (i: number) => () => {
    left.current.push(i);
  };
  return (
    <ul>
      <Surface look={look} />
      {props.items.map((x, i) => (
        <li key={x} onPointerLeave={leave(i)}>{x}</li>
      ))}
    </ul>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /look = computed<Look>\(/);
  assert.match(src('entry.ts'), /this\.leave\(i\)\(\);/);
});

test('Angular compile: rest props tested and read through are one @let, which the strict check narrows', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useState } from 'react';
export function Stage({ className, ...props }: { className?: string; titles?: string[]; speed?: number }) {
  const [active] = useState(0);
  return (
    <div className={className} data-speed={props.speed}>
      {props.titles && props.titles[active] ? <p>{props.titles[active]}</p> : null}
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /@let propsValue = props\(\);/);
  assert.match(src('entry.ts'), /@if \(propsValue\.titles && propsValue\.titles\[active\(\)\]\)/);
});

test('Angular compile: an element ref handed through a hook to a function that only reads it is no escape', async () => {
  const { ng } = await angular({
    'width.ts': `
import { useEffect, type RefObject } from 'react';
function widthOf(ref: RefObject<HTMLElement | null>): number {
  return ref.current?.clientWidth ?? 0;
}
export function useWidth(ref: RefObject<HTMLElement | null>, onWidth: (w: number) => void) {
  useEffect(() => {
    onWidth(widthOf(ref));
  }, [ref, onWidth]);
}
`,
    'Entry.tsx': `
import { useRef, useState } from 'react';
import { useWidth } from './width';
export default function Box() {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useWidth(box, setW);
  return <div ref={box}>{w}</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-ref-escape'), loud(ng).join(' | '));
});

test('Angular compile: an element ref an animation core only reads is no escape', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useEffect, useRef } from 'react';
export default function Pulse({ speed = 1 }: { speed?: number }) {
  const box = useRef<HTMLDivElement | null>(null);
  const dot = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const el = box.current;
    const d = dot.current;
    if (!el || !d) return;
    let id = 0;
    const tick = (t: number) => {
      d.style.transform = \`scale(\${1 + Math.sin((t / 300) * speed) * 0.1})\`;
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [speed]);
  return <div ref={box}><span ref={dot} /></div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /export function mountPulse\(/);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-ref-escape'), loud(ng).join(' | '));
});

test('Angular compile: a row condition that narrows another row value still narrows it in a method of the class', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import type React from 'react';
type Slot = { row: number };
export default function Shelf({ ids, slots, wide }: { ids: string[]; slots: Slot[]; wide: number[] }) {
  return (
    <div>
      {ids.map((id, i) => {
        const slot = id === 'well' ? undefined : slots[i];
        const carousel = !!slot && wide[slot.row] > 0;
        const style = id === 'well' ? ({ width: 10 } as React.CSSProperties) : ({ width: 10, '--sx': carousel ? 'var(--row-' + slot.row + ')' : undefined } as React.CSSProperties);
        return <b key={id} style={style}>{id}</b>;
      })}
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /'--sx': !!slot && this\.wide\(\)\[slot\.row\] > 0 \? /);
  // the condition is read in place: its own @let is left with no reader
  assert.doesNotMatch(src('entry.ts'), /@let carousel/);
});

test('Angular compile: an optional handler of a component written in place of its use is called as React typed it', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
export type Act = { label: string; onClick?: () => void };
function Action({ action }: { action: Act }) {
  return <button type="button" onClick={action.onClick}>{action.label}</button>;
}
export function Foot({ primary, secondary }: { primary?: Act; secondary?: Act }) {
  return (
    <div>
      {secondary && <Action action={secondary} />}
      {primary && <Action action={primary} />}
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /\(click\)="secondaryValue\.onClick\?\.\(\)"/);
});

test('Angular compile: a nullable state tested and then used in arithmetic is read once, so the test narrows it', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useEffect, useState } from 'react';
export function Count({ to }: { to: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => setNow(Date.now()));
    return () => cancelAnimationFrame(id);
  }, []);
  return <p>{now === null ? ' ' : Math.round((to - now) / 1000)}</p>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /@let nowValue = now\(\);/);
});

test('Angular compile: a handler moved into the class takes the value its render tested, as React\'s closure did', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useState } from 'react';
export function Secret() {
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setSecret('sk-' + Date.now())}>make</button>
      {secret ? (
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(secret);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? 'copied' : secret.slice(0, 6)}
        </button>
      ) : null}
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /\(click\)="handleClick\(secretValue\)"/);
  assert.match(code, /async handleClick\(secret: string\)/);
  assert.match(code, /writeText\(secret\)/);
});

test('Angular compile: a value moved into the class under a test that narrowed it takes the narrowed value', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import type { CSSProperties } from 'react';
export type Mark = { title: string; radius?: number };
export function Note({ mark }: { mark?: Mark }) {
  return (
    <div>
      {mark && (
        <p>
          <span style={mark.radius !== undefined ? ({ '--r': mark.radius + 'px' } as CSSProperties) : undefined}>{mark.title}</span>
        </p>
      )}
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /styleValue\(markValue\)/);
  assert.match(code, /protected styleValue\(mark: Mark\)/);
});

test('Angular compile: a ref on a child component passed on whole is a live box of the child', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { forwardRef, useImperativeHandle, useRef, useState, type RefObject } from 'react';
export type ZoneHandle = { add: (name: string) => void };
const Zone = forwardRef<ZoneHandle>(function Zone(_props, ref) {
  const [names, setNames] = useState<string[]>([]);
  useImperativeHandle(ref, () => ({ add: (name: string) => setNames((n) => [...n, name]) }), []);
  return <ul>{names.map((n) => <li key={n}>{n}</li>)}</ul>;
});
function Adder({ zone }: { zone: RefObject<ZoneHandle | null> }) {
  const [count, setCount] = useState(0);
  return (
    <button
      type="button"
      onClick={() => {
        zone.current?.add(count + '.png');
        setCount(count + 1);
      }}
    >
      add {count}
    </button>
  );
}
export default function Demo() {
  const main = useRef<ZoneHandle>(null);
  return (
    <div>
      <Zone ref={main} />
      <Adder zone={main} />
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /\[zone\]="mainBox"/);
  assert.match(code, /mainBox = elementBox\(\(\) => this\.main\(\)\)/);
});

test('Angular compile: a condition alias comparing with a literal (`late = status === \'late\'`) still narrows in a computed', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
type Status = 'packed' | 'shipped' | 'late';
const STOPS = ['packed', 'shipped'] as const;
export default function Track({ status, reached = 'packed' }: { status: Status; reached?: 'packed' | 'shipped' }) {
  const late = status === 'late';
  const at = STOPS.indexOf(late ? reached : status);
  return <ol data-at={at}>{STOPS.length}</ol>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /return STOPS\.indexOf\(status === 'late' \? this\.reached\(\) : status\);/);
});

test('Angular compile: a memo with a type argument keeps it on the computed its statements become', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useMemo } from 'react';
type Look = { tone?: 'plain' | 'loud'; size?: number };
function describe(look: Look): string {
  return JSON.stringify(look);
}
export default function Panel({ loud, size }: { loud: boolean; size: number }) {
  const changed = useMemo<Look>(() => {
    const base = size > 10 ? size : undefined;
    return { tone: loud ? 'loud' : undefined, size: base };
  }, [loud, size]);
  return <pre>{describe(changed)}</pre>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.match(src('entry.ts'), /changed = computed\(\(\): Look => \{/);
});

test('Angular compile: a function value reading its event element, or typed by its context, is a member of the class', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useState } from 'react';
type Picked = { target: { value: string } };
export function Picker({ options, onPick }: { options: string[]; onPick?: (e: Picked) => void }) {
  return <div>{onPick && <em>pick one</em>}{options.map((o) => <button key={o} onClick={() => onPick?.({ target: { value: o } })}>{o}</button>)}</div>;
}
type Group = { label: string; onChange: (v: string | null) => void };
export function Bar({ groups }: { groups: Group[] }) {
  return <div>{groups.map((g) => <button key={g.label} onClick={() => g.onChange(g.label)}>{g.label}</button>)}</div>;
}
export default function Panel() {
  const [pick, setPick] = useState<'a' | 'b'>('a');
  return (
    <div>
      <Picker options={['a', 'b']} onPick={(e) => setPick(e.target.value as 'a' | 'b')} />
      <Bar groups={[{ label: 'A', onChange: (v) => v && setPick(v as 'a' | 'b') }]} />
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  // one identity: a field holding the function, its parameter typed as React typed it from the prop
  // (M5: Picker is its root element, `div[uiPicker]`)
  assert.match(code, /<div uiPicker \[options\]="\['a', 'b'\]" \[onPick\]="\w+"><\/div>/);
  assert.match(code, /protected readonly \w+ = \(e: Picked\) => this\.pick\.set\(e\.target\.value as 'a' \| 'b'\);/);
  // a parameter React typed from the prop's data keeps that type in the class
  assert.match(code, /onChange: \(v: string \| null\) => v && this\.pick\.set\(v as 'a' \| 'b'\)/);
});

test('Angular compile: a function value typed by its declaration (`const onKeys: KeyHandler = (e) => …`) keeps that type', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { useState } from 'react';
type KeyHandler = (event: Pick<KeyboardEvent, 'key' | 'preventDefault'>) => void;
function Field({ keys }: { keys: KeyHandler }) {
  return <input aria-label="Name" onKeyDown={(e) => keys(e)} />;
}
export default function Entry() {
  const [n, setN] = useState(0);
  const onKeys: KeyHandler = (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setN(n + 1);
    }
  };
  return <div><Field keys={onKeys} /><span>{n}</span></div>;
}
`,
  });
  assert.deepEqual(loud(ng).filter((d) => /implicitly has an 'any' type|validation-failed/.test(d)), []);
  await assertCompiles(ng);
  assert.match(src('entry.ts'), /readonly onKeys: KeyHandler = \(e\) =>/);
});
