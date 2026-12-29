import vm from 'node:vm';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { readCapsule, type Capsule, type CapsuleLeft } from '../../src/capsule/index.js';
import type { InstrumentTarget } from '../../src/capsule/instrument/index.js';
import { FrameBuilder } from '../../src/live/bundle.js';
import { prepareComponent, type LiveComponent } from '../../src/live/component.js';
import { PACKAGE_ROOT } from '../helpers.js';
import { cleanPage, clock, openPage as page } from '../readers/page.js';

/** A component of the page under test, driven as a person would drive it, in any of the frameworks. */
export interface Shown {
  container: HTMLElement;
  left: CapsuleLeft[];
  /** functions the component called, as `name(args)` */
  called: string[];
  /** packed, written as text and read again, as it travels */
  pack: () => Capsule;
  follow: (capsule: Capsule) => Promise<CapsuleLeft[]>;
  close: () => Promise<void>;
}

interface Frame { left: CapsuleLeft[]; pack: () => Capsule; follow: (capsule: Capsule) => Promise<CapsuleLeft[]>; close: () => Promise<void> }
type Morph = (container: Element, capsule: Capsule | null, onCall: (name: string, args: unknown[]) => void) => Promise<Frame>;

const FOLDER = join(PACKAGE_ROOT, `.test-build-live-${process.pid}`);
process.on('exit', () => rmSync(FOLDER, { recursive: true, force: true }));
let count = 0;

/**
 * Svelte's transitions are the browser's own animations, and end when those do. The page of these tests has none on purpose:
 * Motion, which looks for them on `Element`, then works out every value itself. So elements get one that lasts as long as it
 * is told to on the page's clock and draws nothing, where Svelte finds it and Motion does not look.
 */
function giveAnimations(): void {
  const animate = (_: unknown, options: number | { duration?: number; delay?: number } = {}): object => {
    const { duration = 0, delay = 0 } = typeof options === 'number' ? { duration: options } : options;
    const started = clock.now;
    let end = 0;
    const animation = {
      playState: 'running',
      onfinish: null as (() => void) | null,
      get currentTime() {
        return Math.min(clock.now - started, duration + delay);
      },
      cancel() {
        clock.clear(end);
        animation.playState = 'idle';
      },
    };
    end = clock.set(() => {
      animation.playState = 'finished';
      animation.onfinish?.();
    }, duration + delay);
    return animation;
  };
  Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true, writable: true });
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Lets everything that waits run: promises, and `ms` of the page's own clock, a frame at a time. What a frame leaves for
 * right after it (a promise, a microtask) runs before the next one, as on a real page: an animation library depends on it.
 */
export async function pass(ms = 0): Promise<void> {
  for (let i = 0; i < 6; i++) await turn();
  for (let left = ms; left > 0; left -= 16) {
    clock.pass(Math.min(left, 16));
    await turn();
  }
  for (let i = 0; i < 6; i++) await turn();
}

/** What a parent was called with. React hands on an event of its own, the others the page's: both are told by their kind. */
const told = (given: unknown): string => {
  const event = given as { type?: unknown; preventDefault?: unknown } | null;
  return typeof event === 'object' && typeof event?.preventDefault === 'function' ? `the ${String(event.type)} event` : (JSON.stringify(given) ?? 'undefined');
};

/** Builds a component for every framework named, and gives a way to show each of them, going on from a capsule or not. */
export async function build(file: string, targets: InstrumentTarget[], props: Record<string, unknown> = {}, exportName?: string): Promise<{ component: LiveComponent; show: (framework: InstrumentTarget, capsule?: Capsule | null) => Promise<Shown> }> {
  await page();
  giveAnimations();
  cleanPage();
  const component = await prepareComponent(file, { targets, folder: join(FOLDER, String(count++)), props, exportName });
  const scripts = new Map<InstrumentTarget, Morph>();
  for (const { framework, source, diagnostics } of component.frames) {
    if (!source) throw new Error(`${framework} has nothing to show: ${JSON.stringify(diagnostics)}`);
    const builder = new FrameBuilder();
    const { js, vendor } = await builder.build(source);
    await builder.dispose();
    vm.runInThisContext(vendor.js, { filename: `${framework}-packages.js` });
    vm.runInThisContext(js, { filename: `${framework}.js` });
    scripts.set(framework, (globalThis as unknown as { morphFrame: Morph }).morphFrame);
  }
  return {
    component,
    show: async (framework, capsule = null) => {
      const container = document.body.appendChild(document.createElement('main'));
      const called: string[] = [];
      const frame = await scripts.get(framework)!(container, capsule, (name, args) => void called.push(`${name}(${args.map(told).join(', ')})`));
      await pass();
      return {
        container,
        left: frame.left,
        called,
        pack: () => {
          const read = readCapsule(JSON.stringify(frame.pack()));
          if ('problem' in read) throw new Error(read.problem);
          return read.capsule;
        },
        follow: async (next) => {
          const stuck = await frame.follow(next);
          await pass();
          return stuck;
        },
        close: async () => {
          await frame.close();
          await pass();
          container.remove();
        },
      };
    },
  };
}
