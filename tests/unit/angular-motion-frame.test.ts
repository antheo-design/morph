/**
 * Framer's frame hooks on Angular over `motion`: useVelocity is a motion value set from the source's velocity on each
 * change (frame.update at the frame's end, again while it is not zero), useAnimationFrame runs its callback on every
 * frame's update step with the time since the first frame; both start in afterRenderEffect and are cancelled in its
 * cleanup. A motion value made from inputs is made in ngOnInit, with the motion values made from it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { PACKAGE_ROOT } from '../helpers.js';

const errors = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

/** Converts one file in a throwaway project inside the package, so framer-motion's types resolve as in a real project. */
async function angular(source: string): Promise<{ ng: TargetResult; code: string; problems: string[] }> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-frame-test-'));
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

test('Angular motion: useVelocity and useAnimationFrame start after render and are cancelled on destroy', async () => {
  const { ng, code, problems } = await angular(`
import { useRef } from 'react';
import { motion, useAnimationFrame, useMotionValue, useScroll, useSpring, useTransform, useVelocity } from 'framer-motion';

export function Marquee({ speed = 40, text }: { speed?: number; text: string }) {
  const { scrollY } = useScroll();
  const scrollVelocity = useVelocity(scrollY);
  const smooth = useSpring(scrollVelocity, { damping: 50, stiffness: 400 });
  const factor = useTransform(smooth, (v) => Math.min(5, Math.abs(v) / 200));
  const x = useMotionValue(0);
  const direction = useRef(1);
  useAnimationFrame((_, delta) => {
    const move = direction.current * speed * (1 + factor.get()) * (delta / 1000);
    x.set((x.get() - move) % 200);
  });
  return (
    <div className="overflow-hidden">
      <motion.div className="whitespace-nowrap" style={{ x }}>{text}</motion.div>
    </div>
  );
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  assert.match(code, /import \{ cancelFrame, frame, motionValue, scroll, springValue, transformValue, type FrameData \} from 'motion';/);
  // the velocity: a motion value, no signal
  assert.ok(code.includes('protected readonly scrollVelocity = motionValue(this.scrollY.getVelocity());'));
  assert.ok(code.includes(`      const update = (): void => {
        const latest = this.scrollY.getVelocity();
        this.scrollVelocity.set(latest);
        if (latest) frame.update(update);
      };
      const stop = this.scrollY.on('change', () => {
        frame.update(update, false, true);
      });
      onCleanup(() => {
        stop();
        cancelFrame(update);
      });`));
  // the frame callback: typed parameters, time since the first frame, cancelled in the cleanup
  assert.ok(code.includes('const callback = (_: number, delta: number) => {'));
  assert.ok(code.includes('this.speed()'), 'reads the input as it is when the frame runs');
  assert.ok(code.includes(`      let start = 0;
      const tick = ({ timestamp, delta }: FrameData): void => {
        if (!start) start = timestamp;
        callback(timestamp - start, delta);
      };
      frame.update(tick, true);
      onCleanup(() => cancelFrame(tick));`));
  assert.ok(!/signal\(/.test(code), 'no signal wraps frame state');
});

test('Angular motion: a motion value made from a required input is made in ngOnInit, with the values made from it', async () => {
  const { ng, code, problems } = await angular(`
import { useEffect, useRef } from 'react';
import { useMotionValue, useSpring } from 'framer-motion';

export function Ticker({ value, start = 0 }: { value: number; start?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const motionValue = useMotionValue(start > value ? value : start);
  const spring = useSpring(motionValue, { damping: 60, stiffness: 100 });
  useEffect(() => {
    motionValue.set(value);
  }, [motionValue, value]);
  useEffect(() => spring.on('change', (latest) => {
    if (ref.current) ref.current.textContent = latest.toFixed(0);
  }), [spring]);
  return <span ref={ref}>{start}</span>;
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  assert.match(code, /export class Ticker implements OnInit \{/);
  assert.match(code, /import \{ motionValue, springValue, type MotionValue \} from 'motion';/);
  assert.ok(code.includes('protected motionValue!: MotionValue<number>;'));
  assert.ok(code.includes('protected spring!: MotionValue<number>;'));
  assert.ok(code.includes(`  ngOnInit(): void {
    this.motionValue = motionValue(this.start() > this.value() ? this.value() : this.start());
    this.spring = springValue(this.motionValue, {`));
});

test('Angular motion: a motion value made from an input and bound by the template is made in ngOnInit, then the element props that read it', async () => {
  const { ng, code, problems } = await angular(`
import { motion, useMotionValue, useTransform } from 'framer-motion';

export function Fade({ level, label }: { level: number; label: string }) {
  const value = useMotionValue(level);
  const opacity = useTransform(value, [0, 1], [0.2, 1]);
  return <motion.span style={{ opacity }}>{label}</motion.span>;
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  assert.ok(code.includes('protected value!: MotionValue<number>;'));
  assert.ok(code.includes('protected opacity!: MotionValue<number>;'));
  assert.ok(code.includes('protected spanMotion!: MotionProps;'));
  assert.match(code, /<span \[motion\]="spanMotion">/);
  assert.ok(code.includes(`  ngOnInit(): void {
    this.value = motionValue(this.level());
    this.opacity = mapValue(this.value, [0, 1], [0.2, 1]);
    this.spanMotion = {
      values: {
        opacity: this.opacity,
      },
    };
  }`));
});

test('Angular motion: useAnimate is createScopedAnimate over the element the scope names, its animations stopped on destroy', async () => {
  const { ng, code, problems } = await angular(`
import { useAnimate } from 'framer-motion';

export function Flip({ label }: { label: string }) {
  const [scope, animate] = useAnimate();
  const run = async () => {
    await animate('.chip', { rotateX: 180 }, { duration: 0.4 });
    await animate('.chip', { rotateX: 0 }, { duration: 0 });
  };
  return (
    <div ref={scope} onMouseEnter={run}>
      <span className="chip inline-block">{label}</span>
    </div>
  );
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  assert.match(code, /import \{ createScopedAnimate, type AnimationPlaybackControls \} from 'motion';/);
  assert.ok(code.includes('<div #scope (mouseenter)="run()">'));
  assert.ok(code.includes(`private readonly scope = viewChild<ElementRef<HTMLElement>>('scope');`));
  assert.ok(code.includes(`  private readonly scopeAnimations: {
    current: HTMLElement | undefined;
    animations: AnimationPlaybackControls[];
  } = {
    current: undefined,
    animations: [],
  };
  protected readonly animate = createScopedAnimate({
    scope: this.scopeAnimations,
  });`));
  assert.ok(code.includes(`    afterRenderEffect(() => {
      this.scopeAnimations.current = this.scope()?.nativeElement;
    });
    inject(DestroyRef).onDestroy(() => {
      for (const animation of this.scopeAnimations.animations) animation.stop();
      this.scopeAnimations.animations.length = 0;
    });`));
  assert.ok(code.includes(`await this.animate(`));
});

test('Angular motion: a spring started from a literal holds numbers, as Framer types useSpring(0)', async () => {
  const { ng, code, problems } = await angular(`
import { useEffect } from 'react';
import { motion, useSpring } from 'framer-motion';

export function Cursor() {
  const x = useSpring(0, { damping: 45, stiffness: 400 });
  const scale = useSpring(1);
  useEffect(() => {
    const move = (e: PointerEvent) => x.set(e.clientX);
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [x]);
  return <motion.div className="dot" style={{ x, scale }} />;
}
`);
  assert.deepEqual(errors(ng), []);
  assert.deepEqual(problems, []);
  assert.ok(code.includes('protected readonly x = springValue<number>(0, {'));
  assert.ok(code.includes('protected readonly scale = springValue<number>(1);'));
});

test('Angular motion: a frame hook given what Framer\'s does not take keeps its error', async () => {
  const { ng } = await angular(`
import { useAnimate, useAnimationFrame, useMotionValue, useVelocity } from 'framer-motion';

export function Both({ a }: { a: number }) {
  const x = useMotionValue(0);
  const v = useVelocity(x, a as never);
  const kept = useAnimationFrame(() => x.set(x.get() + 1));
  const [scope, animate] = useAnimate({ duration: 1 } as never);
  return <div ref={scope} onClick={() => animate(x, 1)}>{String(v)}{String(kept)}</div>;
}
`);
  const errs = errors(ng);
  assert.ok(errs.includes(`motion-hook: useAnimate (Framer Motion) is not converted: useAnimate is given arguments, which Framer's takes none of.`), errs.join('\n'));
  assert.ok(errs.includes('motion-hook: useVelocity (Framer Motion) is not converted: useVelocity is not given one motion value by name.'), errs.join('\n'));
  assert.ok(errs.includes('motion-hook: useAnimationFrame (Framer Motion) is not converted: useAnimationFrame returns nothing to keep.'), errs.join('\n'));
});
