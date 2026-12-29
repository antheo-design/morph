/**
 * Rules found on the benchmark's strict type errors, each shown on the smallest React source: a hook's value parameter
 * with a literal default, a hook's callback listed in an effect, a callback ref that hands its element to the parent's
 * ref, a hook returning `[value, set] as const`, state that may be null tested before a callback, a cast in markup,
 * Framer's `Variants` and `HTMLMotionProps`, attributes for any element, and a field's ChangeEvent in Svelte.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const HOOK = `
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
export function useOutside(ref: RefObject<HTMLElement | null>, handler: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    function onDown(event: PointerEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) handler();
    }
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [ref, handler, enabled]);
}
export function useToggle<T>(initial: T) {
  const [value, setValue] = useState<T>(initial);
  const set = useCallback((next: T) => setValue(next), []);
  return [value, set] as const;
}
`;

const MENU = `
import { useRef, useState } from 'react';
import { useOutside, useToggle } from './hooks';
export function Menu({ items }: { items: string[] }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useToggle('');
  const close = () => setOpen(false);
  useOutside(rootRef, close, open);
  return (
    <div ref={rootRef}>
      <button type="button" onClick={() => setOpen(!open)}>{picked || 'Pick'}</button>
      {open && items.map((item) => <button key={item} type="button" onClick={() => setPicked(item)}>{item}</button>)}
    </div>
  );
}
`;

test('a hook keeps its value parameter typed and live, its callbacks callable, its tuple a tuple', async () => {
  const proj = tempProject({ 'hooks.ts': HOOK, 'Menu.tsx': MENU });
  try {
    const r = await compile(proj.file('Menu.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], tr.target);
      assertAllCompile(tr.target, tr.files);
      const hook = tr.files.find((f) => f.path.startsWith('hooks'))?.contents ?? '';
      // `enabled = true` is a boolean getter; the handler listed in the effect is still the function it was
      assert.match(hook, /enabled: \(\) => boolean \| undefined/, tr.target);
      assert.match(hook, /handler: \(\) => void,/, tr.target);
      assert.doesNotMatch(hook, /handler\(\)\(\)/, tr.target);
      // the effect runs again when `enabled` changes, as React's dependency list says
      if (tr.target === 'vue') assert.match(hook, /watch\(\s*\(\) => enabled\(\) \?\? true/, tr.target);
      else assert.match(hook, /const followed = \$derived\(enabled\(\) \?\? true\);\s*\$effect\(\(\) => \{\s*followed;/, tr.target);
      assert.doesNotMatch(hook, /null \| null/, tr.target);
      if (tr.target === 'vue') assert.match(hook, /return \[value, set\] as const;/);
    }
  } finally {
    proj.remove();
  }
});

const FIELD = `
import { forwardRef, useEffect, useMemo, useRef, useState, type ChangeEvent, type HTMLAttributes } from 'react';
type Key = 'name' | 'size';
type Sort = { key: Key; dir: 'asc' | 'desc' } | null;
const columns: { key: Key | 'note'; label: string }[] = [{ key: 'name', label: 'Name' }, { key: 'note', label: 'Note' }];
export function Tag({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <kbd className={className} {...props} />;
}
export const Field = forwardRef<HTMLInputElement, { rows: { name: string; size: number }[] }>(({ rows }, ref) => {
  const [sort, setSort] = useState<Sort>(null);
  const [text, setText] = useState('');
  const innerRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === '/') innerRef.current?.focus(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((a, b) => (String(a[sort.key]) < String(b[sort.key]) ? -1 : 1) * (sort.dir === 'asc' ? 1 : -1));
  }, [rows, sort]);
  function onChange(event: ChangeEvent<HTMLInputElement>) {
    setText(event.target.value);
  }
  return (
    <div>
      <input
        ref={(node) => {
          innerRef.current = node;
          if (typeof ref === 'function') ref(node);
          else if (ref) ref.current = node;
        }}
        value={text}
        onChange={onChange}
      />
      {columns.map((col) => {
        const active = sort?.key === col.key;
        const dir = !active ? 'none' : sort.dir;
        return <button key={col.key} type="button" data-dir={dir} onClick={() => setSort({ key: col.key as Key, dir: 'asc' })}>{col.label}</button>;
      })}
      <p>{sorted.length}</p>
    </div>
  );
});
`;

test('a forwarded callback ref, nullable state read in callbacks, a cast in markup and a field event stay typed', async () => {
  const proj = tempProject({ 'Field.tsx': FIELD });
  try {
    const r = await compile(proj.file('Field.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], tr.target);
      assert.equal(tr.diagnostics.filter((d) => d.severity === 'error').length, 0, tr.target);
      assertAllCompile(tr.target, tr.files);
      const text = tr.files.map((f) => f.contents).join('\n');
      // the parent's ref reaches the element innerRef holds; nothing calls a `ref` that is not there
      assert.doesNotMatch(text, /typeof ref === 'function'/, tr.target);
      if (tr.target === 'vue') {
        assert.match(text, /el: innerRef,/);
        assert.match(text, /ref="innerRef"/);
        assert.match(text, /const innerRef = ref<HTMLInputElement \| null>\(null\);/);
        assert.match(text, /col\.key as Key/);
        assert.match(text, /const sortValue = sort\.value;/);
      } else {
        assert.match(text, /ref: innerRef = \$bindable\(null\)/);
        assert.match(text, /bind:this=\{innerRef\}/);
        assert.match(text, /const sortValue = sort;/);
        // a field's change event reads the field as currentTarget, as Svelte's handler types give it
        assert.match(text, /event\.currentTarget\.value/);
        // attributes written for any element stay so
        assert.match(text, /HTMLAttributes<HTMLElement>/);
      }
    }
  } finally {
    proj.remove();
  }
});

const MOTION = `
import { forwardRef } from 'react';
import { motion, type HTMLMotionProps, type Variants } from 'framer-motion';
const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } };
const row: Variants = { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 24 } } };
export function Feed({ items }: { items: string[] }) {
  return (
    <motion.ul variants={list} initial="hidden" animate="show">
      {items.map((item) => <motion.li key={item} variants={row}>{item}</motion.li>)}
    </motion.ul>
  );
}
export interface PressProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  label: string;
}
export const Press = forwardRef<HTMLButtonElement, PressProps>(({ label, className, ...props }, ref) => (
  <motion.button ref={ref} type="button" whileTap={{ scale: 0.96 }} className={className} {...props}>{label}</motion.button>
));
`;

test("Framer's Variants and HTMLMotionProps are the target library's own types", async () => {
  const proj = tempProject({ 'Feed.tsx': MOTION });
  try {
    const r = await compile(proj.file('Feed.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], tr.target);
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'props-type-unresolved').map((d) => d.message), [], tr.target);
      assertAllCompile(tr.target, tr.files);
      const text = tr.files.map((f) => f.contents).join('\n');
      assert.doesNotMatch(text, /HTMLMotionProps/, tr.target);
      if (tr.target === 'vue') {
        assert.match(text, /const list: NonNullable<MotionProps\['variants'\]> = \{/);
        assert.match(text, /extends Omit<MotionProps<'button'> & MotionHTMLAttributes<'button'>, 'children'>/);
        assert.match(text, /ref<HTMLButtonElement \| null>/);
      } else {
        assert.match(text, /const list: Variants = \{/);
        assert.match(text, /variants\?: Variants;/);
        assert.match(text, /extends Omit<HTMLButtonAttributes, 'children'>/);
      }
    }
  } finally {
    proj.remove();
  }
});
