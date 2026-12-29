import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';

/** Without what may be text: `Content` finds that out when it runs, which the check cannot know. The render tests see to it. */
const said = (files: Parameters<typeof checkNative>[0]): string[] =>
  checkNative(files, { types: true })
    .findings.filter((f) => f.code !== 'rn-text-maybe')
    .map((f) => `${f.severity} ${f.path}:${f.line} ${f.message}`);

test('the output and its helpers hold up against the types of the packages and the rules of a phone', needsKit, async () => {
  const { files, diagnostics } = await toNative({
    'src.tsx': `
import { useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useInView, useMotionTemplate, useMotionValue, useScroll, useSpring, useTransform, type HTMLMotionProps, type Variants } from 'framer-motion';
const list: Variants = { off: {}, on: { transition: { staggerChildren: 0.05 } } };
const item: Variants = { off: { opacity: 0, y: 12 }, on: (i: number) => ({ opacity: 1, y: 0, transition: { delay: i * 0.1 } }) };
export function Button({ children, ...props }: HTMLMotionProps<'button'>) { return <motion.button whileTap={{ scale: 0.95 }} transition={{ type: 'spring', stiffness: 400, damping: 20 }} {...props}>{children}</motion.button>; }
export function Card({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div><Button onClick={() => setOpen(!open)}>{title}</Button><AnimatePresence>{open && <motion.div key="body" initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }}>{children}</motion.div>}</AnimatePresence></div>;
}
export function List({ names }: { names: string[] }) { return <motion.ul variants={list} initial="off" animate="on">{names.map((name, i) => <motion.li key={name} custom={i} variants={item}>{name}</motion.li>)}</motion.ul>; }
export function Meter({ value }: { value: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const isIn = useInView(ref, { once: true });
  const spring = useSpring(value, { stiffness: 80 });
  const text = useTransform(spring, (v) => Math.round(v));
  const { opacity, scale } = useTransform(spring, [0, 100], { opacity: [0.2, 1], scale: [0.8, 1] });
  const blur = useMotionTemplate\`blur(\${opacity}px)\`;
  return <div ref={ref}>{isIn ? <motion.p style={{ opacity, scale, filter: blur }}><motion.span>{text}</motion.span></motion.p> : null}<svg viewBox="0 0 10 10"><motion.circle cx="5" cy="5" r="4" stroke="red" initial={{ pathLength: 0 }} animate={{ pathLength: value / 100 }} /></svg></div>;
}
export function Reader({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const { scrollYProgress } = useScroll({ container: ref });
  return <div><motion.div style={{ scaleX: scrollYProgress, x, transformOrigin: 'left' }} className="h-1 bg-black" /><div ref={ref} className="h-40 overflow-y-auto">{children}</div></div>;
}`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.deepEqual(said(files), []);
  // a planted fault shows: Motion's props have types here too
  const broken = files.map((file) => ({ ...file, contents: file.contents.replace(/whileTap=\{\{[^}]*\}\}/, 'whileTap={5}') }));
  assert.equal(said(broken).length, 1);
  assert.match(said(broken)[0] ?? '', /src\.tsx.*number/);
});

test('CSS that moves, a drag, a layout and a drag on the window hold up against the types too', needsKit, async () => {
  const { files, diagnostics } = await toNative({
    'src.tsx': `
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion, Reorder, useDragControls, type PanInfo } from 'motion/react';
import { ChevronDown, Loader2 } from 'lucide-react';
export function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div><button onClick={() => setOpen(!open)} className={\`flex rounded px-3 py-2 transition-colors active:scale-95 \${open ? 'bg-black text-white' : 'bg-white text-black'}\`}>{title}<ChevronDown className={\`h-4 w-4 transition-transform duration-200 \${open ? 'rotate-180' : ''}\`} /></button>{open ? children : <Loader2 className="animate-spin" />}</div>;
}
export function Row({ open, children }: { open: boolean; children: ReactNode }) { return <div className={\`grid transition-all \${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}\`}><div className="overflow-hidden">{children}</div></div>; }
export function Choice({ on, ...props }: { on: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className="animate-pulse rounded" {...props}><label htmlFor="a" className={\`flex transition-colors \${on ? 'bg-black' : 'bg-white'}\`}><input id="a" type="radio" name="r" className="h-4 w-4 appearance-none rounded-full bg-white transition checked:bg-black" /></label>
    <a href="/x" className={\`block transition-opacity \${on ? 'opacity-100' : 'opacity-50'}\`}>Link</a><textarea className={\`transition-opacity \${on ? 'opacity-100' : 'opacity-50'}\`} /><img src="https://example.com/a.png" width={20} height={20} alt="" className={\`transition-transform \${on ? 'scale-110' : ''}\`} /></div>;
}
export function Around({ on, children }: { on: boolean; children: ReactNode }) {
  return <div className="flex"><div className={\`transition-colors \${on ? 'text-black' : 'text-white'}\`}><Plan /><Field /></div><button className={\`transition-colors \${on ? 'text-black' : 'text-white'}\`}>{children}</button></div>;
}
export function Field({ bad }: { bad?: boolean }) { return <input className={\`border border-gray-300 transition focus:border-blue-500 \${bad ? 'opacity-50' : ''}\`} />; }
export function Plan({ best }: { best?: boolean }) { return <motion.div whileTap={{ scale: 0.98 }} className={\`h-10 transition-colors \${best ? 'bg-black' : 'bg-white'}\`} />; }
export function Tabs({ names }: { names: string[] }) {
  const [at, setAt] = useState(0);
  return <LayoutGroup id="tabs">{names.map((name, i) => <button key={name} onClick={() => setAt(i)}><span>{name}</span>{i === at && <motion.div layoutId="line" className="h-0.5 bg-black" transition={{ type: 'spring', bounce: 0.2 }} />}</button>)}</LayoutGroup>;
}
export function Sheet({ onClose }: { onClose: () => void }) {
  const controls = useDragControls();
  const end = (_: unknown, info: PanInfo) => { if (info.offset.y > 80 || info.velocity.y > 500) onClose(); };
  return <AnimatePresence><motion.div drag="y" dragControls={controls} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.5 }} onDragEnd={end}><div className="h-6 w-full" onPointerDown={(e) => controls.start(e)} /></motion.div></AnimatePresence>;
}
export function Order() {
  const [items, setItems] = useState(['a', 'b']);
  return <Reorder.Group axis="y" values={items} onReorder={setItems}>{items.map((item) => <Reorder.Item key={item} value={item}>{item}</Reorder.Item>)}</Reorder.Group>;
}
export function Split() {
  const [width, setWidth] = useState(200);
  const from = useRef<number | null>(null);
  useEffect(() => {
    const move = (e: MouseEvent | TouchEvent) => { if (from.current !== null) setWidth(('touches' in e ? e.touches[0]!.clientX : e.clientX) - from.current); };
    const up = () => { from.current = null; };
    window.addEventListener('mousemove', move);
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('touchmove', move); window.removeEventListener('mouseup', up); };
  }, []);
  return <div style={{ width }}><div className="h-4 w-2" onMouseDown={(e) => { from.current = e.clientX - width; }} /></div>;
}`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.line} ${d.code}`), ['26 native-root']);
  assert.deepEqual(said(files), []);
});

test('a value that starts as a plain number, handlers of CSS ends and times worked out as it runs hold up against the types', needsKit, async () => {
  const { files, diagnostics } = await toNative({
    'src.tsx': `
import { useEffect, useState, type ElementType, type ReactNode, type TransitionEvent } from 'react';
import { motion, useSpring, useTransform } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
export function Ring({ value }: { value: number }) {
  const spring = useSpring(0, { stiffness: 100, damping: 20 });
  useEffect(() => { spring.set(value); }, [value, spring]);
  const color = useTransform(spring, [0, 50, 100], ['#ff0000', '#ffff00', '#00ff00']);
  const offset = useTransform(spring, [0, 100], [100, 0]);
  return <svg viewBox="0 0 40 40"><motion.circle cx="20" cy="20" r="16" fill="none" strokeDasharray="100" style={{ stroke: color, strokeDashoffset: offset }} /></svg>;
}
export function Fade({ as: Tag = 'div', on }: { as?: ElementType; on: boolean }) { return <Tag className={'transition-opacity ' + (on ? 'opacity-100' : 'opacity-0')} onTransitionEnd={() => {}}>Hi</Tag>; }
export function Toast({ open, items, slow, children }: { open: boolean; items: string[]; slow: number; children: ReactNode }) {
  const [here, setHere] = useState(true);
  const ended = (e: TransitionEvent<HTMLDivElement>) => { if (e.target === e.currentTarget && e.propertyName === 'opacity') setHere(open); };
  if (!here) return null;
  return <div className={\`transition-opacity \${open ? 'opacity-100 duration-500' : 'opacity-0 duration-100'}\`} onTransitionEnd={ended}>
    <button className="transition-transform active:scale-95" onTransitionEnd={() => setHere(true)}>Go<ChevronDown className={open ? 'rotate-180 transition-transform' : 'transition-transform'} onTransitionEnd={(e) => { if (e.elapsedTime > 1) setHere(true); }} /></button>
    <div className={\`grid transition-all \${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}\`} onTransitionEnd={() => setHere(true)}><div className="overflow-hidden">{children}</div></div>
    {items.map((item, i) => <p key={item} className="animate-pulse" style={{ animationDelay: \`\${i * 100}ms\`, animationDuration: \`\${slow}s\` }} onAnimationIteration={() => setHere(true)}>{item}</p>)}
    <motion.div className={open ? 'opacity-100 transition-opacity' : 'opacity-0 transition-opacity'} onTransitionEnd={() => setHere(true)} animate={{ padding: open ? '10px 20px' : '0px', background: '#ff0000' }} />
  </div>;
}`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.deepEqual(said(files), []);
});

test('no text is called bare in a row that opens, or in words that move beside a box that does', needsKit, async () => {
  const { files } = await toNative({
    'src.tsx': `
import { useState } from 'react';
import { motion } from 'framer-motion';
export function Answer({ words }: { words: string }) {
  const [open, setOpen] = useState(false);
  return <section><button onClick={() => setOpen(!open)}>More</button><div className={\`grid transition-[grid-template-rows] duration-300 \${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}\`}><div className="overflow-hidden"><p>{words}</p></div></div></section>;
}
export function Tabs({ names }: { names: string[] }) {
  const [tab, setTab] = useState(0);
  return <div><button onClick={() => setTab(tab + 1)}><motion.span layoutId="pill" className="absolute inset-0 bg-white" /><span>Next</span></button><motion.p key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>{names[tab]} view</motion.p></div>;
}`,
  });
  assert.ok(files.some((f) => /motion-row/.test(f.path)), 'the row that opens is not in the output');
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => `${f.severity} ${f.path}:${f.line} ${f.message}`), []);
});
