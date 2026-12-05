/**
 * A value typed as Framer's `MotionProps` spread on a motion element (`<motion.h1 {...motionProps}>`) is the element's
 * `[motion]` object on Angular, in source order with the element's own Framer props, and the type is the directive's
 * `MotionProps`: the spread directive would write each key as an attribute.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { PACKAGE_ROOT } from '../helpers.js';

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

/** Converts one file in a throwaway project inside the package, so framer-motion's types resolve as in a real project. */
async function angular(source: string): Promise<{ ng: TargetResult; code: string; problems: string[] }> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-spread-test-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Entry.tsx'), source);
    const r = await compile(join(dir, 'Entry.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const { problems } = await compileAngular(ng.files, false, dir);
    return { ng, code: ng.files.map((f) => f.contents).join('\n'), problems: problems.map((x) => `${x.path}: ${x.message}`) };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('Angular motion: a MotionProps prop spread alone on a motion element is its [motion] value', async () => {
  const { ng, code, problems } = await angular(`
import { motion, type MotionProps } from 'framer-motion';

export function Rise({ label, motionProps = { initial: { opacity: 0 }, animate: { opacity: 1 } } }: { label: string; motionProps?: MotionProps }) {
  return <motion.h1 className="title" {...motionProps}>{label}</motion.h1>;
}
`);
  assert.deepEqual(loud(ng), []);
  assert.deepEqual(problems, []);
  assert.match(code, /<h1 \[motion\]="motionProps\(\)" class="title">/);
  assert.match(code, /public readonly motionProps = input<MotionProps>\(\{/);
  assert.match(code, /import \{ Motion, type MotionProps \} from '\.\/motion\.directive';/);
  assert.doesNotMatch(code, /spreadProps|SpreadProps/);
});

test('Angular motion: props that inherit only MotionProps, the rest spread on a motion element: the directive\'s props are inputs the rest carries', async () => {
  const { ng, code, problems } = await angular(`
import { motion, type MotionProps } from 'framer-motion';

interface FadeProps extends Omit<MotionProps, 'children' | 'exit'> {
  label: string;
  delay?: number;
}

export function Fade({ label, delay = 0, ...props }: FadeProps) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay }} {...props}>
      {label}
    </motion.div>
  );
}
`);
  // the component takes fewer props than in React: a warning, so the file is partial, not clean
  const heard = loud(ng);
  assert.equal(heard.length, 1, heard.join('\n'));
  assert.deepEqual(problems, []);
  assert.ok(ng.diagnostics.some((d) => d.code === 'motion-prop' && d.severity === 'warning' && d.message.includes('(initial, animate, transition, variants, whileHover, whileTap, whileFocus, whileInView, viewport)')));
  assert.match(code, /public readonly whileHover = input<MotionProps\['whileHover'\]>\(\);/);
  assert.doesNotMatch(code, /input<MotionProps\['exit'\]>/);
  assert.match(code, /<div \[motion\]="divMotion\(\)">/);
  assert.match(code, /transition: \{\n\s+delay: this\.delay\(\),\n\s+\},\n\s+\.\.\.this\.props\(\),\n\s+\}\)\);/);
  assert.doesNotMatch(code, /spreadProps|SpreadProps|restProps/);
});

test('Angular motion: MotionProps spreads and the element\'s own Framer props make one object, a later one winning', async () => {
  const { ng, code, problems } = await angular(`
import { motion, type MotionProps } from 'framer-motion';

const enter: MotionProps = { initial: { y: 8 }, animate: { y: 0 } };

export function Card({ label, extra }: { label: string; extra?: MotionProps }) {
  return (
    <motion.div {...enter} whileHover={{ scale: 1.05 }} {...extra}>
      {label}
    </motion.div>
  );
}
`);
  assert.deepEqual(loud(ng), []);
  assert.deepEqual(problems, []);
  assert.match(code, /<div \[motion\]="divMotion\(\)">/);
  assert.ok(code.includes(`protected readonly divMotion = computed<MotionProps>(() => ({
    ...enter,
    whileHover: {
      scale: 1.05,
    },
    ...this.extra(),
  }));`));
  assert.match(code, /public readonly extra = input<MotionProps>\(\);/);
  assert.match(code, /^const enter: MotionProps = \{$/m);
  assert.doesNotMatch(code, /spreadProps|SpreadProps/);
});
