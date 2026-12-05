/**
 * Framer Motion's DOM hooks, useInView and useScroll, on Svelte over the framework-free `motion` package (inView,
 * scroll), as Framer writes them: started in an effect, stopped by its cleanup, an option with no counterpart refused
 * by name. useInView's value is React state on every target: effects that list it re-run when it changes (Svelte reads
 * the `$state`, Vue watches the Ref motion-v returns), and motion-v is handed the element Ref, not a `{ current }` box.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const REVEAL = `import { useEffect, useRef, useState } from 'react';
import { useInView } from 'motion/react';

export function Reveal({ label, once }: { label: string; once?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref as React.RefObject<Element>, { once, margin: '-50px' });
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    if (inView) setSeen((n) => n + 1);
  }, [inView]);
  return <div ref={ref} style={{ opacity: inView ? 1 : 0 }}>{label} {seen}</div>;
}
`;

const PROGRESS = `import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'motion/react';

export function Progress() {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const opacity = useTransform(scrollYProgress, [0, 1], [0.2, 1]);
  return <div ref={ref}><motion.div style={{ scaleX: scrollYProgress, opacity }} /></div>;
}
`;

const code = (files: { path: string; contents: string }[], ext: string): string => files.filter((f) => f.path.endsWith(ext)).map((f) => f.contents).join('\n');

test('useInView on Svelte: $state set by motion\'s inView in an effect, the effect that lists it re-runs', async () => {
  const p = tempProject({ 'components/Reveal.tsx': REVEAL });
  try {
    const r = await compile(p.file('components/Reveal.tsx'), { targets: ['svelte', 'vue'] });
    const svelte = r.targets.find((x) => x.target === 'svelte');
    assert.ok(svelte);
    assert.equal(svelte.status, 'clean', svelte.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
    const s = code(svelte.files, '.svelte');
    assert.match(s, /import \{ inView as motionInView \} from 'motion';/);
    assert.match(s, /let inView = \$state\(false\);/);
    // the ref's element when the effect runs; teardown is the effect's return
    assert.match(s, /const element = ref\.current;\s*if \(!element\) return;/);
    // `once` not written out: read in the effect, and leaving sets false unless once
    assert.match(s, /const once2? = once;/);
    assert.match(s, /return once2?\s*\?\s*undefined\s*:\s*\(\) => \{\s*inView = false;\s*\};/);
    assert.match(s, /return motionInView\(\s*element,[\s\S]*margin: '-50px'/);
    // the effect that lists inView reads it (it re-runs when the value changes)
    assert.match(s, /\$effect\(\(\) => \{\s*inView;/);
    const vue = r.targets.find((x) => x.target === 'vue');
    assert.ok(vue);
    assert.equal(vue.status, 'clean', vue.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
    const v = code(vue.files, '.vue');
    assert.match(v, /useInView\(ref, \{/);
    assert.doesNotMatch(v, /get current\(\)/);
    assert.match(v, /\(\) => inView\.value/);
  } finally {
    p.remove();
  }
});

test('useScroll on Svelte: motionValues set from scroll()\'s info, the target element and offset passed on', async () => {
  const p = tempProject({ 'components/Progress.tsx': PROGRESS });
  try {
    const r = await compile(p.file('components/Progress.tsx'), { targets: ['svelte', 'vue'] });
    for (const tr of r.targets) assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n')}`);
    const s = code(r.targets.find((x) => x.target === 'svelte')?.files ?? [], '.svelte');
    assert.match(s, /const scrollYProgress = motionValue\(0\);/);
    assert.match(s, /return scroll\(\s*\(_progress, \{ y \}\) => \{\s*scrollYProgress\.set\(y\.progress\);\s*\},\s*\{\s*target: ref\.current \?\? undefined,\s*offset: \['start end', 'end start'\],?\s*\},?\s*\);/);
    // the motion value goes to the motion action, not into a style string
    assert.match(s, /scaleX: scrollYProgress/);
    assert.doesNotMatch(s, /\$state\(motionValue/);
    // Vue: motion-v applies motion values in a style as they are (no px helper around them)
    const v = code(r.targets.find((x) => x.target === 'vue')?.files ?? [], '.vue');
    assert.match(v, /scaleX: scrollYProgress,/);
    assert.doesNotMatch(v, /toPx\(scrollYProgress\)/);
  } finally {
    p.remove();
  }
});

test('Svelte: useSpring(0) is a number spring; a hook result named like its motion function imports it under a free name', async () => {
  const p = tempProject({
    'components/Ticker.tsx': "import { useEffect } from 'react';\nimport { motion, useMotionValue, useSpring } from 'motion/react';\n\nexport function Ticker({ to }: { to: number }) {\n  const motionValue = useMotionValue(0);\n  const x = useSpring(0, { stiffness: 100 });\n  useEffect(() => {\n    motionValue.set(to);\n    x.set(to * 2);\n  }, [to]);\n  return <motion.div style={{ x }} />;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Ticker.tsx'), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
    const s = code(tr.files, '.svelte');
    assert.match(s, /import \{ motionValue as motionMotionValue, springValue \} from 'motion';/);
    assert.match(s, /const motionValue = motionMotionValue\(0\);/);
    assert.match(s, /const x = springValue<number>\(0, \{/);
  } finally {
    p.remove();
  }
});

test('useMotionTemplate kept in a name: transformValue reading each motion value on Svelte, the tag itself on Vue', async () => {
  const p = tempProject({
    'components/Glow.tsx': "import { motion, useMotionTemplate, useMotionValue } from 'motion/react';\n\nconst SPREAD = 40;\n\nexport function Glow() {\n  const x = useMotionValue(0);\n  const bg = useMotionTemplate`radial-gradient(circle at ${x}px 50%, red, transparent ${SPREAD}%)`;\n  return <motion.div style={{ background: bg }} onMouseMove={(e) => x.set(e.clientX)} />;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Glow.tsx'), { targets: ['svelte', 'vue'] });
    for (const tr of r.targets) assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n')}`);
    const s = code(r.targets.find((x) => x.target === 'svelte')?.files ?? [], '.svelte');
    assert.match(s, /import \{ motionValue, transformValue \} from 'motion';/);
    assert.match(s, /const bg = transformValue\(\(\) => `radial-gradient\(circle at \$\{x\.get\(\)\}px 50%, red, transparent \$\{SPREAD\}%\)`\);/);
    assert.match(s, /background: bg/);
    const v = code(r.targets.find((x) => x.target === 'vue')?.files ?? [], '.vue');
    assert.match(v, /const bg = useMotionTemplate`radial-gradient\(circle at \$\{x\}px/);
  } finally {
    p.remove();
  }
});

test('Svelte: useMotionTemplate written inline, or reading a prop, is refused by name', async () => {
  const p = tempProject({
    'components/Glow.tsx': "import { motion, useMotionTemplate, useMotionValue } from 'motion/react';\n\nexport function Glow({ size }: { size: number }) {\n  const x = useMotionValue(0);\n  const ring = useMotionTemplate`${x}px ${size}px`;\n  return <motion.div style={{ background: useMotionTemplate`radial-gradient(circle at ${x}px 50%, red, transparent)`, boxShadow: ring }} />;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Glow.tsx'), { targets: ['svelte'] });
    const errors = (r.targets[0]?.diagnostics ?? []).filter((d) => d.severity === 'error' && d.code === 'motion-hook').map((d) => d.message);
    assert.ok(errors.some((m) => /useMotionTemplate is written inline/.test(m)), errors.join('\n'));
    assert.ok(errors.some((m) => /useMotionTemplate reads size, a reactive value that is not a motion value/.test(m)), errors.join('\n'));
  } finally {
    p.remove();
  }
});

test('an option motion has no counterpart for keeps the hook refused, the option named', async () => {
  const p = tempProject({
    'components/Bar.tsx': "import { motion, useScroll } from 'motion/react';\n\nexport function Bar() {\n  const { scrollYProgress } = useScroll({ layoutEffect: false });\n  return <motion.div style={{ scaleX: scrollYProgress }} />;\n}\n",
  });
  try {
    const r = await compile(p.file('components/Bar.tsx'), { targets: ['svelte'] });
    const errors = r.targets[0]?.diagnostics.filter((d) => d.severity === 'error') ?? [];
    assert.ok(errors.some((d) => d.code === 'motion-hook' && /useScroll's option layoutEffect has no counterpart in motion's scroll/.test(d.message)), JSON.stringify(errors));
  } finally {
    p.remove();
  }
});
