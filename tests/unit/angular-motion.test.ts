/**
 * Framer Motion on Angular: the `[motion]` directive (one file per conversion, imported), exits through
 * `animate.leave`, the props it cannot play reported by name, and the value hooks as `motion` functions.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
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

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
const file = (ng: TargetResult, path: string): string => ng.files.find((f) => f.path === path)?.contents ?? '';

test('Angular motion: Framer props become one [motion] object; the directive is one file both components import', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Knob } from './ui/Knob';
export default function Panel() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)}>Toggle</button>
      <Knob on={open} />
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }}>
            Hello
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
`,
    'ui/Knob.tsx': `
import { motion } from 'framer-motion';
export function Knob({ on }: { on: boolean }) {
  return <motion.span whileHover={{ scale: 1.1 }} animate={{ x: on ? 20 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 32 }} />;
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.files.filter((f) => f.path === 'motion.directive.ts').length, 1, ng.files.map((f) => f.path).join(', '));
  const entry = file(ng, 'entry.ts');
  assert.match(entry, /import \{ Motion, MotionPresence, type MotionProps \} from '\.\/motion\.directive';/);
  assert.match(entry, /<ng-container motionPresence>/);
  // the props object is a typed member of the class, the template names it
  assert.match(entry, /<div \[motion\]="divMotion">/);
  assert.doesNotMatch(entry, /import type \{ MotionProps \}/, 'the type rides in the one import of the directive');
  assert.match(entry, /protected readonly divMotion: MotionProps = \{\s*initial: \{\s*opacity: 0,\s*y: 8,?\s*\},\s*animate: \{\s*opacity: 1,\s*y: 0,?\s*\},\s*exit: \{\s*opacity: 0,?\s*\},\s*transition: \{\s*type: 'spring',\s*stiffness: 380,\s*damping: 30/);
  // read signals: a computed
  assert.match(file(ng, 'ui/knob.ts'), /protected readonly spanMotion = computed<MotionProps>\(/);
  assert.match(file(ng, 'ui/knob.ts'), /import \{ Motion(, type MotionProps)? \} from '\.\.\/motion\.directive';/);
  const directive = file(ng, 'motion.directive.ts');
  assert.match(directive, /from 'motion';/);
  assert.match(directive, /'\(animate\.leave\)': 'leave\(\$event\)'/);
  assert.match(directive, /export class Motion \{/);
  assert.match(directive, /inject\(DestroyRef\)\.onDestroy\(/);
  assert.doesNotMatch(entry + file(ng, 'ui/knob.ts'), /framer-motion|class Motion/);
});

test('Angular motion: layout is played by its directive; mode="wait" and initial={false} are played', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { AnimatePresence, motion } from 'framer-motion';
export default function Swap({ copied }: { copied: boolean }) {
  return (
    <motion.div layout className="card">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={copied ? 'a' : 'b'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{copied ? 'Copied' : 'Copy'}</motion.span>
      </AnimatePresence>
    </motion.div>
  );
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  // layout is played by the [motionLayout] directive (v0.2 M2), not reported
  assert.ok(!ng.diagnostics.some((d) => d.code === 'motion-prop' && /layout/.test(d.message)), loud(ng).join(' | '));
  assert.match(file(ng, 'entry.ts'), /\[motionLayout\]="\{ layout: true \}"/);
  // the AnimatePresence is a [motionPresence] container its motion elements read `initial` and `mode` from (exact)
  assert.ok(!ng.diagnostics.some((d) => d.code === 'animate-presence' && d.severity !== 'info'), loud(ng).join(' | '));
  const entry = file(ng, 'entry.ts');
  assert.match(entry, /<ng-container \[motionPresence\]="\{ initial: false, mode: 'wait' \}">/);
  assert.match(entry, /import \{ Motion, MotionPresence(, type MotionProps)? \} from '\.\/motion\.directive';/);
  assert.ok(!ng.diagnostics.some((d) => d.severity === 'error'), loud(ng).join(' | '));
  const directive = file(ng, 'motion.directive.ts');
  // present at the first render: held at `animate` with initial: false; added later with mode: 'wait': hidden until the
  // exits in the same AnimatePresence have ended, which the leave animation registers
  assert.match(directive, /const presentAtFirst = this\.presence\?\.first \?\? false;/);
  assert.match(directive, /const held = props\.initial === false \|\| \(presentAtFirst && presence\?\.props\(\)\.initial === false\);/);
  assert.match(directive, /presence\.props\(\)\.mode === 'wait'[^]*element\.style\.display = 'none';[^]*Promise\.all\(presence\.exits\)/);
  assert.match(directive, /exits\?\.add\(done\);[^]*exits\?\.delete\(done\);\s*event\.animationComplete\(\);/);
  assert.match(directive, /afterNextRender\(\(\) => \(this\.first = false\)\);/);
});

test('Angular motion: what the presence directive cannot time is said', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { AnimatePresence, motion } from 'framer-motion';
export default function Panel({ open, more }: { open: boolean; more: boolean }) {
  return (
    <div>
      <AnimatePresence initial={false} mode="wait">
        {open && (
          <div key="a">
            {more && <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }}>more</motion.p>}
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  const said = ng.diagnostics.filter((d) => d.code === 'animate-presence' && d.severity === 'warning').map((d) => d.message);
  assert.ok(said.some((m) => /<div> is not a motion element, so with mode="wait" it enters at once/.test(m)), said.join(' | '));
  assert.ok(said.some((m) => /initial animation of <motion\.p> inside a condition, list or key of a child/.test(m)), said.join(' | '));
});

test('Angular motion: variants by label, and the value hooks as motion functions bound to styles', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { motion, useMotionValue, useSpring, type Variants } from 'framer-motion';
const list: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } };
const row: Variants = { hidden: { opacity: 0, y: 4 }, show: { opacity: 1, y: 0 } };
export default function Feed({ items }: { items: string[] }) {
  const x = useMotionValue(0);
  const smooth = useSpring(x, { stiffness: 300 });
  return (
    <motion.ul variants={list} initial="hidden" animate="show" style={{ x: smooth }} onPointerMove={(e) => x.set(e.clientX / 10)}>
      {items.map((item) => <motion.li key={item} variants={row}>{item}</motion.li>)}
    </motion.ul>
  );
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  const entry = file(ng, 'entry.ts');
  assert.match(entry, /import \{ motionValue, springValue, type Variants \} from 'motion';/);
  assert.doesNotMatch(entry, /import type \{ Variants \}/, 'the type rides in the one import of motion');
  assert.match(entry, /readonly x = motionValue\(0\)/);
  assert.match(entry, /readonly smooth = springValue\(this\.x, \{\s*stiffness: 300,?\s*\}\)/);
  assert.match(entry, /values: \{\s*x: this\.smooth,?\s*\}/);
  assert.match(entry, /<li \[motion\]="liMotion">/);
  assert.match(entry, /protected readonly liMotion: MotionProps = \{\s*variants: row,?\s*\}/);
});

test('Angular motion: useInView and useScroll start motion inView / scroll after render, torn down by the effect; useMotionTemplate is a transform', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useRef } from 'react';
import { motion, useInView, useMotionTemplate, useMotionValue, useScroll } from 'framer-motion';
export default function Reveal({ label }: { label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  const seen = useInView(box, { once: true, margin: '-50px', root: frame });
  const shown = useInView(box);
  const { scrollYProgress, scrollX } = useScroll({ target: box, offset: ['start end', 'end start'] });
  const x = useMotionValue(0);
  const glow = useMotionTemplate\`radial-gradient(circle at \${x}px 50%, red, transparent)\`;
  return (
    <section ref={frame}>
      <div ref={box} style={{ opacity: seen ? 1 : 0 }} className={shown ? 'on' : 'off'}>{label}</div>
      <motion.div style={{ scaleX: scrollYProgress, x: scrollX, background: glow }} onPointerMove={(e) => x.set(e.clientX)} />
    </section>
  );
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  const entry = file(ng, 'entry.ts');
  assert.match(entry, /import \{ inView, motionValue, scroll, transformValue \} from 'motion';/);
  // the template reads a signal; the scroll values are motion values, set by scroll's info as Framer sets them
  assert.match(entry, /readonly seen = signal\(false\)/);
  assert.match(entry, /readonly scrollYProgress = motionValue\(0\)/);
  assert.match(entry, /readonly scrollX = motionValue\(0\)/);
  // once: true leaves it in view; without once, leaving sets it back
  assert.match(entry, /inView\(\s*element,\s*\(\) => \{\s*this\.seen\.set\(true\);\s*\},\s*\{\s*root: this\.frame\(\)\?\.nativeElement \?\? undefined,\s*margin: '-50px',?\s*\}/);
  assert.match(entry, /\(\) => \{\s*this\.shown\.set\(true\);\s*return \(\) => this\.shown\.set\(false\);\s*\}/);
  assert.match(entry, /scroll\(\s*\(_progress, \{ x, y \}\) => \{\s*this\.scrollYProgress\.set\(y\.progress\);\s*this\.scrollX\.set\(x\.current\);\s*\},\s*\{\s*target: this\.box\(\)\?\.nativeElement \?\? undefined,\s*offset: \['start end', 'end start'\],?\s*\}/);
  // every watcher is started in an afterRenderEffect and stopped through its cleanup
  assert.equal(entry.match(/afterRenderEffect\(\(onCleanup\) => \{/g)?.length, 3);
  assert.equal(entry.match(/onCleanup\(\s*(inView|scroll)\(/g)?.length, 3);
  assert.match(entry, /readonly glow = transformValue\(\(\) => `radial-gradient\(circle at \$\{this\.x\.get\(\)\}px 50%, red, transparent\)`\)/);
  assert.match(entry, /values: \{\s*scaleX: this\.scrollYProgress,\s*x: this\.scrollX,\s*background: this\.glow,?\s*\}/);
});

test('Angular motion: a hook option with no counterpart, and a template of a plain value, stay reported by name', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { useRef } from 'react';
import { motion, useInView, useMotionTemplate, useMotionValue } from 'framer-motion';
export default function Card({ hue }: { hue: number }) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box, { amount: 0.5, fallback: true });
  const x = useMotionValue(0);
  const tint = useMotionTemplate\`hsl(\${hue} 80% \${x}%)\`;
  return <motion.div ref={box} style={{ color: tint }} className={seen ? 'on' : ''} />;
}
`,
  });
  const errors = ng.diagnostics.filter((d) => d.severity === 'error' && d.code === 'motion-hook').map((d) => d.message);
  assert.equal(errors.length, 2, errors.join(' | '));
  assert.ok(errors.some((m) => /useInView .*option fallback has no counterpart in motion's inView/.test(m)), errors.join(' | '));
  assert.ok(errors.some((m) => /useMotionTemplate .*hue is interpolated, which is not a motion value/.test(m)), errors.join(' | '));
});

test('Angular motion: useTransform of one value and a function is a transform of its latest value; a member named like motion\'s function keeps the call', async () => {
  const ng = await angular({
    'Entry.tsx': `
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
export default function Meter() {
  const motionValue = useMotionValue(0);
  const springValue = useSpring(motionValue, { stiffness: 200 });
  const width = useTransform(springValue, (v) => \`\${v * 100}%\`);
  return <motion.div style={{ width }} onPointerMove={(e) => motionValue.set(e.clientX / 400)} />;
}
`,
  });
  assert.ok(ng.validated, loud(ng).join(' | '));
  assert.deepEqual(loud(ng), []);
  const entry = file(ng, 'entry.ts');
  assert.match(entry, /readonly motionValue = motionValue\(0\)/);
  assert.match(entry, /readonly springValue = springValue\(this\.motionValue, \{\s*stiffness: 200,?\s*\}\)/);
  assert.match(entry, /readonly width = transformValue\(\(\) => \{\s*const v = this\.springValue\.get\(\);\s*return `\$\{v \* 100\}%`;\s*\}\)/);
});
