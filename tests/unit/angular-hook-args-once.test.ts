/**
 * Framer's useTransform and useSpring read their arguments again on every render; motion's mapValue, transformValue
 * and springValue on Angular read them when the value is made. useTransform over ranges given props or state is made
 * exact (an effect re-reads the ranges and follows the source); any other call given props or state (a transform
 * function, a spring config) is converted with a `hook-args-once` warning that names them (the file is partial); a call
 * given only constants, refs and motion values is not warned about, and useMotionValue (which reads its initial value
 * once in React too) never is.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { PACKAGE_ROOT } from '../helpers.js';

/** Converts one file in a throwaway project inside the package, so framer-motion's types resolve as in a real project. */
async function angular(source: string): Promise<{ ng: TargetResult; problems: string[]; code: string }> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-args-once-test-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Entry.tsx'), source);
    const r = await compile(join(dir, 'Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const { problems } = await compileAngular(ng.files, false, dir);
    return { ng, problems: problems.map((x) => `${x.path}: ${x.message}`), code: ng.files.map((f) => f.contents).join('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const onceWarnings = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.code === 'hook-args-once').map((d) => d.message);

test('useTransform over ranges given props: exact, a motion value an effect sets from the ranges and the source; no warning', async () => {
  const { ng, problems, code } = await angular(`
import { motion, useMotionValue, useTransform } from 'framer-motion';
export function Meter({ low = 0, high = 100 }: { low?: number; high?: number }) {
  const x = useMotionValue(50);
  const width = useTransform(x, [low, high], [0, 200]);
  return <motion.div style={{ width }} onClick={() => x.set(x.get() + 10)}>meter</motion.div>;
}
`);
  assert.deepEqual(problems, []);
  assert.equal(ng.status, 'clean', ng.diagnostics.map((d) => d.message).join('\n'));
  assert.deepEqual(onceWarnings(ng), []);
  // made once the inputs are set, then kept current by an effect that reads the ranges and follows the source
  assert.match(code, /this\.width = motionValue\(transform\(\[this\.low\(\), this\.high\(\)\], \[0, 200\]\)\(this\.x\.get\(\)\)\);/);
  assert.ok(code.includes(`effect((onCleanup) => {
      const map = transform([this.low(), this.high()], [0, 200]);
      const source = this.x;
      this.width.set(map(source.get()));
      onCleanup(source.on('change', (latest) => this.width.set(map(latest))));
    });`), code);
  assert.match(code, /import \{[^}]*\bmotionValue\b[^}]*\btransform\b[^}]*\} from 'motion';/);
  assert.ok(!code.includes('mapValue'));
});

test('useSpring given a config from props, and a transform function that reads state: each warned', async () => {
  const { ng, problems } = await angular(`
import { useState } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
export function Follow({ stiffness = 300 }: { stiffness?: number }) {
  const [gain, setGain] = useState(2);
  const x = useMotionValue(0);
  const scaled = useTransform(x, (v: number) => v * gain);
  const smooth = useSpring(scaled, { stiffness, damping: 30 });
  return <motion.div style={{ x: smooth }} onClick={() => { setGain(gain + 1); x.set(x.get() + 20); }}>follow</motion.div>;
}
`);
  assert.deepEqual(problems, []);
  const once = onceWarnings(ng);
  assert.equal(once.length, 2, once.join('\n'));
  assert.ok(once.some((m) => /useTransform\(\) is given "gain"/.test(m) && /transformValue\(\)/.test(m)), once.join('\n'));
  assert.ok(once.some((m) => /useSpring\(\) is given "stiffness"/.test(m) && /springValue\(\)/.test(m)), once.join('\n'));
});

test('constants, motion values and useMotionValue from a prop: no hook-args-once', async () => {
  const { ng, problems } = await angular(`
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
export function Still({ start = 0 }: { start?: number }) {
  const x = useMotionValue(start);
  const width = useTransform(x, [0, 100], [0, 200]);
  const smooth = useSpring(width, { stiffness: 200 });
  return <motion.div style={{ width: smooth }} onClick={() => x.set(x.get() + 10)}>still</motion.div>;
}
`);
  assert.deepEqual(problems, []);
  assert.deepEqual(onceWarnings(ng), []);
});
